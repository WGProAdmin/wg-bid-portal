import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { hubAuth, portal } from '../lib/supabase.js';
import { fetchProfile } from '../lib/boardApi.js';
import { signInUser, signOutHere } from '../lib/auth.js';

const AuthContext = createContext(null);

// Account problems that end the session. The sign-in screen then says why.
const ENDING_CODES = ['session_expired', 'account_inactive', 'no_access'];

// One session for the whole app: cleaners use it to bid, admins, directors and office staff also use it for the dashboard.
// Cleaners, directors and admins sign in through the cleaner portal. Office staff who only have a property database
// (hub) login use that instead; the two never run at once, and the cleaner portal one wins if both exist.
export function AuthProvider({ children }) {
  const [portalSession, setPortalSession] = useState(portal ? undefined : null); // undefined = still checking
  const [hubSession, setHubSession] = useState(hubAuth ? undefined : null);
  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [endedCode, setEndedCode] = useState(''); // why a session was ended for the user, if it was

  useEffect(() => {
    if (!portal) return undefined;
    let live = true;
    portal.auth.getSession().then(({ data }) => { if (live) setPortalSession(data.session || null); });
    const { data } = portal.auth.onAuthStateChange((_event, next) => setPortalSession(next));
    return () => { live = false; data.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!hubAuth) return undefined;
    let live = true;
    hubAuth.auth.getSession().then(({ data }) => { if (live) setHubSession(data.session || null); });
    const { data } = hubAuth.auth.onAuthStateChange((_event, next) => setHubSession(next));
    return () => { live = false; data.subscription.unsubscribe(); };
  }, []);

  const source = portalSession ? 'portal' : hubSession ? 'hub' : null;
  const session = portalSession || hubSession || (portalSession === undefined || hubSession === undefined ? undefined : null);

  const endSession = useCallback((code) => { setEndedCode(code); signOutHere(); }, []);
  const signOut = useCallback(() => { setEndedCode(''); return signOutHere(); }, []);
  const signIn = useCallback(async (identifier, password) => {
    await signInUser(identifier, password);
    setEndedCode('');
  }, []);
  const retryProfile = useCallback(() => setAttempt((n) => n + 1), []);

  const userId = session?.user?.id || null;
  // The server says what this account may do on the dashboard; until the profile loads, the answer is nothing.
  const permissions = useMemo(() => (profile && Array.isArray(profile.permissions) ? profile.permissions : []), [profile]);
  const isAdmin = Boolean(profile && profile.can_admin);
  const can = useCallback((perm) => permissions.includes(perm), [permissions]);

  useEffect(() => {
    setProfile(null);
    setProfileError(false);
    if (!userId) return undefined;
    let live = true;
    fetchProfile()
      .then((p) => { if (live) setProfile(p); })
      .catch((err) => {
        if (!live) return;
        if (ENDING_CODES.includes(err.code)) endSession(err.code);
        else setProfileError(true);
      });
    return () => { live = false; };
  }, [userId, source, attempt, endSession]);

  const value = useMemo(
    () => ({ session, userId, source, profile, isAdmin, permissions, can, profileError, retryProfile, endedCode, signIn, signOut, endSession }),
    [session, userId, source, profile, isAdmin, permissions, can, profileError, retryProfile, endedCode, signIn, signOut, endSession],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
