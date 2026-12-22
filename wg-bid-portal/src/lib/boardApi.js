import { hub, portal } from './supabase.js';
import { config } from './config.js';
import { activeSession, sessionHeaders } from './session.js';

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

// Cleaner calls go through the submit-bid Edge Function (see supabase/functions/submit-bid) with the signed-in session
// token. The bids and requests tables have no public policies, so nothing writes to them from the browser directly.
async function callSubmitBid(payload) {
  const active = portal ? await activeSession() : null;
  if (!active) throw coded('session_expired');
  const res = await fetch(`${config.portalUrl}/functions/v1/submit-bid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: config.portalAnonKey, ...sessionHeaders(active) },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw coded(body.code || 'generic', body.error);
  return body;
}

export const submitBid = (payload) => callSubmitBid(payload);
export const fetchProfile = async () => (await callSubmitBid({ action: 'me' })).user;

// Properties that are in the database but not on the board. Name, property ID or city; three letters at least.
export const lookupProperties = async (query) => (await callSubmitBid({ action: 'lookup_properties', query })).results || [];
export const requestListing = (payload) => callSubmitBid({ action: 'request_listing', ...payload });
export const myRequests = async () => (await callSubmitBid({ action: 'my_requests' })).requests || [];
