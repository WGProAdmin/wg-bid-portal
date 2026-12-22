import { hubAuth, portal } from './supabase.js';

// The one sign-in this page is using. A cleaner portal session comes first; staff who only have a property database
// (hub) login use that one instead. `source` tells the Edge Functions which of the two the token belongs to.
export async function activeSession() {
  if (portal) {
    const { data } = await portal.auth.getSession();
    if (data?.session) return { token: data.session.access_token, source: 'portal' };
  }
  if (hubAuth) {
    const { data } = await hubAuth.auth.getSession();
    if (data?.session) return { token: data.session.access_token, source: 'hub' };
  }
  return null;
}

export const sessionHeaders = (active) => ({
  Authorization: `Bearer ${active.token}`,
  ...(active.source === 'hub' ? { 'x-wg-auth-source': 'hub' } : {}),
});
