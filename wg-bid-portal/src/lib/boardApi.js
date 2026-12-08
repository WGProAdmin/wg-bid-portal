import { hub, portal } from './supabase.js';
import { config } from './config.js';

export async function fetchBoard() {
  if (!hub) throw new Error('not_configured');
  const { data, error } = await hub
    .from('bid_board')
    .select('*')
    .order('market_name', { ascending: true })
    .order('property_name', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

const coded = (code, message) => { const e = new Error(message || code); e.code = code; return e; };

// Cleaner bids go through the submit-bid Edge Function (see supabase/functions/submit-bid) with the cleaner's
// session token. The bids table has no public policies, so nothing writes to it from the browser directly.
async function callSubmitBid(payload) {
  const { data } = portal ? await portal.auth.getSession() : { data: {} };
  const token = data?.session?.access_token;
  if (!token) throw coded('session_expired');
  const res = await fetch(`${config.portalUrl}/functions/v1/submit-bid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: config.portalAnonKey, Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw coded(body.code || 'generic', body.error);
  return body;
}

export const submitBid = (payload) => callSubmitBid(payload);
export const fetchProfile = async () => (await callSubmitBid({ action: 'me' })).user;
