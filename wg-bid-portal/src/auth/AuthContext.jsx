import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { portal } from '../lib/supabase.js';
import { fetchProfile } from '../lib/boardApi.js';
import { signInUser, signOutHere } from '../lib/auth.js';

const AuthContext = createContext(null);

// One session for the whole app: cleaners use it to bid, admins and directors also use it for the dashboard.
export function AuthProvider({ children }) {
  const [session, setSession] = useState(portal ? undefined : null); // undefined = still checking
  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [endedCode, setEndedCode] = useState(''); // why a session was ended for the user, if it was

  useEffect(() => {
    if (!portal) return undefined;
    let live = true;
    portal.auth.getSession().then(({ data }) => { if (live) setSession(data.session || null); });
    const { data } = portal.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => { live = false; data.subscription.unsubscribe(); };
  }, []);

  const endSession = useCallback((code) => { setEndedCode(code); signOutHere(); }, []);
  const signOut = useCallback(() => { setEndedCode(''); return signOutHere(); }, []);
  const signIn = useCallback(async (identifier, password) => {
    await signInUser(identifier, password);
    setEndedCode('');
  }, []);
  const retryProfile = useCallback(() => setAttempt((n) => n + 1), []);

  const userId = session?.user?.id || null;
  // The server says whether this account can open the dashboard; until the profile loads, the answer is no.
  const isAdmin = Boolean(profile && profile.can_admin);

  useEffect(() => {
    setProfile(null);
    setProfileError(false);
    if (!userId) return undefined;
    let live = true;
    fetchProfile()
      .then((p) => { if (live) setProfile(p); })
      .catch((err) => {
        if (!live) return;
        if (err.code === 'session_expired' || err.code === 'account_inactive') endSession(err.code);
        else setProfileError(true);
      });
    return () => { live = false; };
  }, [userId, attempt, endSession]);

  const value = useMemo(
    () => ({ session, userId, profile, isAdmin, profileError, retryProfile, endedCode, signIn, signOut, endSession }),
    [session, userId, profile, isAdmin, profileError, retryProfile, endedCode, signIn, signOut, endSession],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
