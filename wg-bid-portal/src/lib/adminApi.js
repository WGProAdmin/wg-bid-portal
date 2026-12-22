import { config } from './config.js';
import { portal } from './supabase.js';
import { activeSession, sessionHeaders } from './session.js';

// Admin calls go to the bids-admin Edge Function with the signed-in user's Supabase Auth token (a cleaner portal session,
// or a property database login for office staff, which adds the x-wg-auth-source header). What an account may do is
// decided on the server for every call; the page only uses `permissions` from the profile to decide what to show.

const fail = (code, message) => { const e = new Error(message || code); e.code = code; return e; };

async function call(action, payload) {
  if (!portal) throw new Error('not_configured');
  const active = await activeSession();
  if (!active) throw fail('session_expired');
  const res = await fetch(`${config.portalUrl}/functions/v1/bids-admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: config.portalAnonKey, ...sessionHeaders(active) },
    body: JSON.stringify({ action, payload }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) throw fail('session_expired', body.error);
  // 'forbidden' = this account can use the dashboard but not this action; 'not_admin' = no dashboard access at all.
  if (res.status === 403) throw fail(body.code === 'forbidden' ? 'forbidden' : 'not_admin', body.error);
  if (!res.ok) throw fail('request_failed', body.error);
  return body;
}

export const listListings = async () => (await call('list_listings')).listings || [];
export const searchProperties = async (query) => (await call('search_properties', { query })).results || [];
export const createListing = (payload) => call('create_listing', payload);
export const cancelListing = (listing_id) => call('cancel_listing', { listing_id });
export const approveBid = ({ bid_id, listing_id, payout_amount, awarded_user_id }) => call('approve_bid', { bid_id, listing_id, payout_amount, awarded_user_id });
export const denyBid = (bid_id) => call('deny_bid', { bid_id });

// Cleaner requests for properties that are in the database but not on the board.
export const listRequests = async () => (await call('list_requests')).requests || [];
export const listFromRequest = (payload) => call('list_from_request', payload);
export const declineRequest = (request_id, note) => call('decline_request', { request_id, note });

// Potential properties that have been quoted but are not onboarded yet.
export const listProspects = async () => (await call('list_prospects')).prospects || [];
export const saveProspect = (payload) => call('save_prospect', payload);
export const createProspectListing = (payload) => call('create_prospect_listing', payload);
export const linkProspect = (prospect_id, property_id) => call('link_prospect', { prospect_id, property_id });
