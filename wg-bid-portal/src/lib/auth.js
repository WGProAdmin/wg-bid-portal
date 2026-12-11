import { portal } from './supabase.js';
import { config } from './config.js';

const coded = (code) => { const e = new Error(code); e.code = code; return e; };

// Everyone signs in the same way they do in the cleaner portal: Teammate ID or email, plus password.
// Cleaners, regional directors and admins all use this one step; what they can open afterwards is decided on the server.
async function loginViaPortal(identifier, password) {
  let res;
  try {
    res = await fetch(`${config.portalUrl}/functions/v1/auth-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: config.portalAnonKey },
      body: JSON.stringify({ identifier, password }),
    });
  } catch (e) {
    throw coded('network');
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) throw coded('invalid');
  if (res.status === 403) throw coded('inactive');
  if (res.status === 429) throw coded('too_many');
  if (!res.ok) throw coded('generic');
  // The response also carries the user record. Only the session tokens are used; nothing else is kept or logged.
  const { access_token, refresh_token } = body.session || {};
  if (!access_token || !refresh_token) throw coded('no_session');
  const { error } = await portal.auth.setSession({ access_token, refresh_token });
  if (error) throw coded('generic');
}

// 'local' ends this browser's session only, so signing out here never signs a cleaner out of the cleaner portal elsewhere.
export async function signInUser(identifier, password) {
  if (!portal) throw coded('generic');
  const typed = identifier.trim();
  try {
    await loginViaPortal(typed, password);
  } catch (err) {
    // Admins and directors used to sign in with email and password straight against Supabase Auth. If the shared login
    // cannot start a session for an email, try that route once so nobody loses access. Anything else is final.
    if (!typed.includes('@') || !['invalid', 'no_session'].includes(err.code)) throw err;
    const { error } = await portal.auth.signInWithPassword({ email: typed, password });
    if (error) throw error.status === 429 ? coded('too_many') : err;
  }
}

export const signOutHere = () => (portal ? portal.auth.signOut({ scope: 'local' }) : Promise.resolve());
