import { createClient } from '@supabase/supabase-js';
import { config, boardConfigured, portalConfigured } from './config.js';

// Property database: public, read-only board data (anon key, no session).
export const hub = boardConfigured
  ? createClient(config.hubUrl, config.hubAnonKey, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'wg-bid-portal-hub-anon' } })
  : null;

// Property database staff sign-in (admin and onboarding logins). Kept apart from `hub` above, which never holds a session.
// The session is only used to prove who the person is to the Edge Functions; the page never queries the hub with it.
export const hubAuth = boardConfigured
  ? createClient(config.hubUrl, config.hubAnonKey, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'wg-bid-portal-hub-session' } })
  : null;

// Cleaner portal: owns contractor identity, bids and the Edge Functions. Cleaner, director and admin sign-in lives here.
export const portal = portalConfigured
  ? createClient(config.portalUrl, config.portalAnonKey, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;
