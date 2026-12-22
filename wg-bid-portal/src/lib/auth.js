import { hubAuth, portal } from './supabase.js';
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

// Order for an email: the shared cleaner portal sign-in, then the older direct cleaner portal route, then the property
// database (hub) login that office staff already use. A Teammate ID has no email, so it only ever uses the first step.
// Anything other than "wrong password for this route" is final, so a lockout or an inactive account is never retried.
export async function signInUser(identifier, password) {
  if (!portal) throw coded('generic');
  const typed = identifier.trim();
  try {
    await loginViaPortal(typed, password);
  } catch (err) {
    if (!typed.includes('@') || !['invalid', 'no_session'].includes(err.code)) throw err;

    const direct = await portal.auth.signInWithPassword({ email: typed, password });
    if (!direct.error) return;
    if (direct.error.status === 429) throw coded('too_many');

    if (hubAuth) {
      const staff = await hubAuth.auth.signInWithPassword({ email: typed, password });
      if (!staff.error) return;
      if (staff.error.status === 429) throw coded('too_many');
    }
    throw err;
  }
}

// 'local' ends this browser's sessions only, so signing out here never signs a cleaner out of the cleaner portal elsewhere.
export const signOutHere = () => Promise.all([
  portal ? portal.auth.signOut({ scope: 'local' }) : null,
  hubAuth ? hubAuth.auth.signOut({ scope: 'local' }) : null,
]);
