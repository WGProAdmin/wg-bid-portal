// bids-admin: admin actions for the bid portal (cleaner portal project for users, bids and requests; hub for listings,
// prospects and payouts).
// Caller identity: a cleaner portal session (admin or Regional Director), or a property database (hub) login for staff
//   (sent with the x-wg-auth-source: hub header). Legacy {id, password} actors still work until the Auth cutover.
//   What each caller may do is decided in perms.ts and checked per action below.
// Audit trail: approve, deny, auto-deny and listing-cancel write rows to bid_events; list_listings returns events per listing.
// Deploy with verify_jwt = false (the function does its own authentication). Keep actor.ts and perms.ts identical to submit-bid's.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { bearerToken, type HubMe, resolveActor, resolveHubActor } from "./actor.ts";
import { type Perm, permsFor } from "./perms.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-wg-auth-source',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// URL of the shared property database (wg-property-database). Not secret.
const PROPDB_URL = Deno.env.get('PROPDB_URL') || 'https://rqdnzhnjkxkmjafupzmu.supabase.co';

// What a caller needs to hold for each action. An action that is not listed here does not exist.
const REQUIRED: Record<string, Perm> = {
  list_listings: 'view',
  search_properties: 'listings',
  create_listing: 'listings',
  cancel_listing: 'listings',
  approve_bid: 'decide',
  deny_bid: 'decide',
  list_requests: 'requests',
  list_from_request: 'requests',
  decline_request: 'requests',
  list_prospects: 'prospects',
  save_prospect: 'prospects',
  create_prospect_listing: 'prospects',
  link_prospect: 'decide',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Text that goes into a PostgREST or() filter: commas, parentheses and wildcards would change the filter.
const cleanTerm = (v: unknown) => String(v ?? '').replace(/[,()%*\\"'`;:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const text = (v: unknown, max: number): string | null => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};
// A whole number in [lo, hi], or null when blank. NaN marks an invalid value.
const whole = (v: unknown, lo: number, hi: number): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : NaN;
};
const httpUrl = (v: unknown): string | null | false => {
  const s = text(v, 500);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : false;
  } catch {
    return false;
  }
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { status: 200, headers: corsHeaders });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: corsHeaders });

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  const bad = (error: string, status = 400) => json({ error }, status);

  try {
    const { action, actor, payload } = await req.json().catch(() => ({}));
    const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, any>;

    // own = this project (cleaner portal): users, bids, bid_events, bid_requests, notifications.
    const own = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

    const propKey = Deno.env.get('PROPDB_SERVICE_ROLE_KEY');
    if (!propKey) return json({ error: 'Server misconfigured: PROPDB_SERVICE_ROLE_KEY not set.' }, 500);
    // propDb = the shared property database: properties, bid_listings, bid_prospects (pricing only through RPCs).
    const propDb = createClient(PROPDB_URL, propKey, { auth: { persistSession: false } });

    // Identify the caller. The page says which sign-in it holds with x-wg-auth-source; without it the cleaner portal
    // session is tried first and a hub session second. Legacy {id, password} actors stay until the Auth cutover.
    const token = bearerToken(req);
    const hubHint = req.headers.get('x-wg-auth-source') === 'hub';
    let portalMe: any = null;
    let hubMe: HubMe | null = null;
    let via = 'token';
    if (hubHint) {
      if (!token) return json({ error: 'Not authorized.' }, 401);
      const h = await resolveHubActor(propDb, token, 'bids-admin');
      if (!h.me) return json({ error: 'Not authorized.' }, h.reason === 'no_hub_role' ? 403 : 401);
      hubMe = h.me;
      via = 'hub';
    } else {
      const who = await resolveActor(own, req, actor, [], 'bids-admin');
      if (who.me) {
        portalMe = who.me;
        via = who.via;
      } else if (token && who.reason === 'missing_actor') {
        const h = await resolveHubActor(propDb, token, 'bids-admin');
        if (h.me) { hubMe = h.me; via = 'hub'; }
        else return json({ error: 'Not authorized.' }, h.reason === 'no_hub_role' ? 403 : 401);
      } else {
        return json({ error: 'Not authorized.' }, who.reason === 'missing_actor' ? 401 : 403);
      }
    }

    const perms = new Set<Perm>(hubMe ? permsFor('hub', hubMe.role) : permsFor('portal', portalMe.role));
    if (perms.size === 0) return json({ error: 'Admin privileges required.' }, 403);
    const required = REQUIRED[String(action)];
    if (!required) return bad('Unknown action.');
    if (!perms.has(required)) return json({ error: 'This account cannot do that.', code: 'forbidden' }, 403);
    const canSeeContacts = perms.has('decide');

    // Who is acting, for the audit trail and for created_by / decided_by.
    // Hub staff have no users row, so decided_by stays empty for them and the event carries their hub id and name.
    const actorName: string | null = hubMe ? hubMe.name : portalMe.name ?? null;
    const eventActor = hubMe ? `hub:${hubMe.hub_user_id}` : String(portalMe.id);
    const eventBase = { actor_name: actorName, actor_role: hubMe ? `hub_${hubMe.role}` : portalMe.role, via };
    const decidedBy: string | null = hubMe ? null : String(portalMe.id);
    const createdBy: string | null = hubMe ? hubMe.hub_user_id : null;

    // Audit rows. Writing the audit row is best-effort: a failed insert is logged and reported as a warning, and never
    // undoes a decision.
    const logEvents = async (rows: Record<string, unknown>[]): Promise<boolean> => {
      if (!rows.length) return true;
      const { error } = await own.from('bid_events').insert(rows);
      if (error) {
        console.error('bids-admin bid_events insert failed:', error.message);
        return false;
      }
      return true;
    };
    const withWarnings = (warnings: string[], extra: Record<string, unknown> = {}) =>
      json({ success: true, ...extra, ...(warnings.length ? { warnings } : {}) });
    // In-app notifications (the cleaner portal bell). Best-effort.
    const notify = async (rows: Record<string, unknown>[]) => {
      if (!rows.length) return;
      const { error } = await own.from('notifications').insert(rows);
      if (error) console.error('bids-admin notifications insert failed:', error.message);
    };

    // A payout range is whole dollars, minimum not above maximum. Returns an error message or the cleaned pair.
    const payoutPair = (rawMin: unknown, rawMax: unknown): { min: number | null; max: number | null } | string => {
      const min = whole(rawMin, 1, 100000);
      const max = whole(rawMax, 1, 100000);
      if (Number.isNaN(min) || Number.isNaN(max)) return 'Payout amounts must be whole dollars above zero.';
      if (min !== null && max !== null && min > max) return 'The payout minimum cannot be above the maximum.';
      return { min, max };
    };

    // A property that can be put up for bid: in the hub, active, not deleted.
    const listableProperty = async (id: unknown) => {
      if (!UUID.test(String(id))) return null;
      const { data } = await propDb.from('properties').select('id, property_id, name, status, deleted_at').eq('id', id).maybeSingle();
      return data && !data.deleted_at && data.status === 'active' ? data : null;
    };

    if (action === 'search_properties') {
      const q = cleanTerm(p.query);
      let query = propDb.from('properties')
        .select('id, property_id, name, address, city, state, zip_code, square_footage, listing_link, status, review_status')
        .is('deleted_at', null)
        .eq('status', 'active')
        .order('name')
        .limit(25);
      // Name, property ID (code), address or city.
      if (q) query = query.or(`name.ilike.%${q}%,property_id.ilike.%${q}%,address.ilike.%${q}%,city.ilike.%${q}%`);
      const { data, error } = await query;
      if (error) return json({ error: error.message }, 500);
      const rows = data || [];
      // Flag the ones that already have an open listing so the page can say so instead of failing on create.
      let openIds = new Set<string>();
      if (rows.length) {
        const { data: open } = await propDb.from('bid_listings').select('property_id').eq('status', 'open').in('property_id', rows.map((r: any) => r.id));
        openIds = new Set((open || []).map((o: any) => o.property_id));
      }
      return json({ results: rows.map((r: any) => ({ ...r, has_open_listing: openIds.has(r.id) })) });
    }

    if (action === 'create_listing') {
      const { property_id, notes_for_cleaners } = p;
      if (!property_id) return bad('property_id is required.');
      const range = payoutPair(p.target_payout_min, p.target_payout_max);
      if (typeof range === 'string') return bad(range);
      if (!(await listableProperty(property_id))) return bad('That property was not found or is not active.', 404);
      const { data: existing } = await propDb.from('bid_listings').select('id').eq('property_id', property_id).eq('status', 'open').limit(1);
      if (existing && existing.length) return json({ error: 'This property already has an open bid listing.' }, 409);
      const { error } = await propDb.from('bid_listings').insert({
        property_id,
        target_payout_min: range.min,
        target_payout_max: range.max,
        notes_for_cleaners: text(notes_for_cleaners, 1000),
        created_by: createdBy,
      });
      if (error) return json({ error: error.message }, 500);
      return json({ success: true });
    }

    if (action === 'cancel_listing') {
      const { listing_id } = p;
      if (!listing_id) return bad('listing_id is required.');
      const { data: before } = await propDb.from('bid_listings').select('property_id, prospect_id').eq('id', listing_id).maybeSingle();
      const { data: cancelled, error } = await propDb.from('bid_listings')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', listing_id).eq('status', 'open')
        .select('id');
      if (error) return json({ error: error.message }, 500);

      const warnings: string[] = [];
      // Only log when an open listing was actually cancelled.
      if (cancelled && cancelled.length) {
        // A prospect that was up for bid goes back to potential.
        if (before?.prospect_id && !before.property_id) {
          const { error: pErr } = await propDb.from('bid_prospects')
            .update({ status: 'potential', updated_at: new Date().toISOString() })
            .eq('id', before.prospect_id).eq('status', 'bidding');
          if (pErr) { console.error('bids-admin prospect reset failed:', pErr.message); warnings.push('prospect_not_reset'); }
        }
        const { count } = await own.from('bids').select('id', { count: 'exact', head: true }).eq('listing_id', listing_id).eq('status', 'pending');
        const ok = await logEvents([{
          bid_id: null, listing_id, event: 'listing_cancelled', actor: eventActor,
          detail: { ...eventBase, pending_bids: count ?? 0 },
        }]);
        if (!ok) warnings.push('events_not_logged');
      }
      return withWarnings(warnings, { cancelled: cancelled ? cancelled.length : 0 });
    }

    if (action === 'list_listings') {
      const { data: listings, error: lErr } = await propDb.from('bid_listings')
        .select('id, property_id, prospect_id, status, target_payout_min, target_payout_max, notes_for_cleaners, awarded_amount, awarded_user_id, created_at, filled_at')
        .order('created_at', { ascending: false });
      if (lErr) return json({ error: lErr.message }, 500);

      const propertyIds = [...new Set((listings || []).map((l: any) => l.property_id).filter(Boolean))];
      let propertiesById: Record<string, any> = {};
      if (propertyIds.length) {
        const { data: props } = await propDb.from('properties').select('id, property_id, name, address, city, state').in('id', propertyIds);
        propertiesById = Object.fromEntries((props || []).map((x: any) => [x.id, x]));
      }
      const prospectIds = [...new Set((listings || []).filter((l: any) => !l.property_id && l.prospect_id).map((l: any) => l.prospect_id))];
      let prospectsById: Record<string, any> = {};
      if (prospectIds.length) {
        const { data: pros } = await propDb.from('bid_prospects').select('id, name, address, city, state').in('id', prospectIds);
        prospectsById = Object.fromEntries((pros || []).map((x: any) => [x.id, x]));
      }

      const listingIds = (listings || []).map((l: any) => l.id);
      const bidsByListing: Record<string, any[]> = {};
      const eventsByListing: Record<string, any[]> = {};
      if (listingIds.length) {
        const { data: bids } = await own.from('bids').select('*').in('listing_id', listingIds).order('submitted_at', { ascending: false });
        for (const b of (bids || [])) {
          // Contact details go to accounts that can decide on bids; others see who bid and how much.
          const row = canSeeContacts ? b : { ...b, cleaner_phone: null, cleaner_email: null, user_id: null };
          (bidsByListing[b.listing_id] ||= []).push(row);
        }

        // Audit trail: every event for these listings, newest first.
        const { data: events, error: eErr } = await own.from('bid_events')
          .select('id, bid_id, listing_id, event, actor, detail, created_at')
          .in('listing_id', listingIds)
          .order('created_at', { ascending: false });
        if (eErr) console.error('bids-admin bid_events read failed:', eErr.message);
        for (const e of (events || [])) {
          (eventsByListing[e.listing_id] ||= []).push(e);
        }
      }

      const result = (listings || []).map((l: any) => {
        const prospect = !l.property_id && l.prospect_id ? prospectsById[l.prospect_id] : null;
        return {
          ...l,
          is_prospect: !l.property_id && Boolean(l.prospect_id),
          // A prospect listing shows its prospect where a property would be, with no property code.
          property: l.property_id
            ? propertiesById[l.property_id] || null
            : prospect ? { id: null, property_id: null, name: prospect.name, address: prospect.address, city: prospect.city, state: prospect.state } : null,
          bids: bidsByListing[l.id] || [],
          events: eventsByListing[l.id] || [],
        };
      });
      return json({ listings: result });
    }

    if (action === 'approve_bid') {
      const { bid_id, listing_id, payout_amount, awarded_user_id } = p;
      if (!bid_id || !listing_id || !payout_amount) return bad('bid_id, listing_id, and payout_amount are required.');

      // A listing for a prospect has no property yet, so approving fills it and records the payout on the prospect;
      // pricing is only written when the prospect is linked to its onboarded property.
      const { data: listing } = await propDb.from('bid_listings').select('id, property_id, prospect_id').eq('id', listing_id).maybeSingle();
      if (!listing) return bad('Listing not found.', 404);
      const rpcName = listing.property_id ? 'approve_bid_listing' : 'approve_prospect_listing';

      // Snapshot the bid before it changes so the event records what the cleaner originally bid.
      const { data: before } = await own.from('bids').select('bid_amount, status').eq('id', bid_id).maybeSingle();

      const { error: rpcErr } = await propDb.rpc(rpcName, {
        p_listing_id: listing_id,
        p_payout_amount: payout_amount,
        p_awarded_user_id: awarded_user_id ?? null,
        p_awarded_bid_id: bid_id,
      });
      if (rpcErr) return json({ error: rpcErr.message }, 500);

      const warnings: string[] = [];
      const now = new Date().toISOString();
      const { error: approveErr } = await own.from('bids').update({ status: 'approved', decided_at: now, decided_by: decidedBy, bid_amount: payout_amount }).eq('id', bid_id);
      if (approveErr) {
        console.error('bids-admin approve status update failed:', approveErr.message);
        warnings.push('bid_status_not_updated');
      }
      // Auto-deny any other pending bids on the same listing.
      const { data: autoDenied, error: autoErr } = await own.from('bids')
        .update({ status: 'denied', decided_at: now, decided_by: decidedBy })
        .eq('listing_id', listing_id).eq('status', 'pending').neq('id', bid_id)
        .select('id, bid_amount');
      if (autoErr) {
        console.error('bids-admin auto-deny failed:', autoErr.message);
        warnings.push('auto_deny_failed');
      }

      const denied = autoDenied || [];
      const rows: Record<string, unknown>[] = [];
      if (!approveErr) {
        rows.push({
          bid_id, listing_id, event: 'approved', actor: eventActor,
          detail: {
            ...eventBase,
            payout_amount,
            original_bid_amount: before?.bid_amount ?? null,
            previous_status: before?.status ?? null,
            awarded_user_id: awarded_user_id ?? null,
            auto_denied: denied.length,
            ...(listing.property_id ? {} : { prospect_id: listing.prospect_id }),
          },
        });
      }
      for (const b of denied) {
        rows.push({
          bid_id: b.id, listing_id, event: 'auto_denied', actor: eventActor,
          detail: { ...eventBase, bid_amount: b.bid_amount, awarded_bid_id: bid_id },
        });
      }
      if (!(await logEvents(rows))) warnings.push('events_not_logged');

      return withWarnings(warnings);
    }

    if (action === 'deny_bid') {
      const { bid_id } = p;
      if (!bid_id) return bad('bid_id is required.');

      const { data: before } = await own.from('bids').select('listing_id, status, bid_amount').eq('id', bid_id).maybeSingle();
      const { data: denied, error } = await own.from('bids')
        .update({ status: 'denied', decided_at: new Date().toISOString(), decided_by: decidedBy })
        .eq('id', bid_id)
        .select('id');
      if (error) return json({ error: error.message }, 500);

      const warnings: string[] = [];
      if (denied && denied.length) {
        const ok = await logEvents([{
          bid_id, listing_id: before?.listing_id ?? null, event: 'denied', actor: eventActor,
          detail: { ...eventBase, previous_status: before?.status ?? null, bid_amount: before?.bid_amount ?? null },
        }]);
        if (!ok) warnings.push('events_not_logged');
      }
      return withWarnings(warnings);
    }

    // ---- Requests: cleaners asking for a hub property that is not on the board yet ----

    if (action === 'list_requests') {
      const { data: rows, error } = await own.from('bid_requests').select('*').order('created_at', { ascending: false }).limit(200);
      if (error) return json({ error: error.message }, 500);
      const list = rows || [];
      // A request whose property has since been listed (by someone else) can just be linked to that listing.
      const pending = list.filter((r: any) => r.status === 'pending').map((r: any) => r.hub_property_id);
      let openByProperty: Record<string, string> = {};
      if (pending.length) {
        const { data: open } = await propDb.from('bid_listings').select('id, property_id').eq('status', 'open').in('property_id', pending);
        openByProperty = Object.fromEntries((open || []).map((o: any) => [o.property_id, o.id]));
      }
      return json({
        requests: list.map((r: any) => ({
          ...r,
          cleaner_phone: canSeeContacts ? r.cleaner_phone : null,
          cleaner_email: canSeeContacts ? r.cleaner_email : null,
          open_listing_id: r.status === 'pending' ? openByProperty[r.hub_property_id] ?? null : null,
        })),
      });
    }

    if (action === 'list_from_request') {
      const { request_id, notes_for_cleaners } = p;
      if (!UUID.test(String(request_id))) return bad('request_id is required.');
      const range = payoutPair(p.target_payout_min, p.target_payout_max);
      if (typeof range === 'string') return bad(range);

      const { data: request } = await own.from('bid_requests').select('*').eq('id', request_id).maybeSingle();
      if (!request) return bad('Request not found.', 404);
      if (request.status !== 'pending') return json({ error: 'This request was already handled.' }, 409);
      if (!(await listableProperty(request.hub_property_id))) return bad('That property was not found or is not active.', 404);

      // Use the open listing if one appeared since the request, otherwise create it.
      let listingId: string | null = null;
      const { data: existing } = await propDb.from('bid_listings').select('id').eq('property_id', request.hub_property_id).eq('status', 'open').limit(1);
      if (existing && existing.length) {
        listingId = existing[0].id;
      } else {
        const { data: created, error } = await propDb.from('bid_listings').insert({
          property_id: request.hub_property_id,
          target_payout_min: range.min,
          target_payout_max: range.max,
          notes_for_cleaners: text(notes_for_cleaners, 1000),
          created_by: createdBy,
        }).select('id').single();
        if (error) return json({ error: error.message }, 500);
        listingId = created.id;
      }

      const now = new Date().toISOString();
      const { data: updated, error: uErr } = await own.from('bid_requests')
        .update({ status: 'listed', listing_id: listingId, decided_by: decidedBy, decided_by_name: actorName, decided_at: now, updated_at: now })
        .eq('id', request_id).eq('status', 'pending')
        .select('id');
      if (uErr) return json({ error: uErr.message }, 500);
      const warnings: string[] = [];
      if (!updated || !updated.length) warnings.push('request_not_updated');

      const es = request.preferred_language === 'es';
      await notify([{
        recipient_id: request.user_id, audience: 'cleaner', type: 'bid_request',
        title: es ? 'Su propiedad solicitada está abierta para ofertas' : 'Your requested property is open for bids',
        body: es ? `${request.property_name} ya está en el tablero de ofertas.` : `${request.property_name} is now on the bid board.`,
        subject_user_id: request.user_id, ref_id: null,
      }]);
      return withWarnings(warnings, { listing_id: listingId });
    }

    if (action === 'decline_request') {
      const { request_id } = p;
      if (!UUID.test(String(request_id))) return bad('request_id is required.');
      const note = text(p.note, 500);
      const now = new Date().toISOString();
      const { data: updated, error } = await own.from('bid_requests')
        .update({ status: 'declined', decision_note: note, decided_by: decidedBy, decided_by_name: actorName, decided_at: now, updated_at: now })
        .eq('id', request_id).eq('status', 'pending')
        .select('user_id, property_name, preferred_language');
      if (error) return json({ error: error.message }, 500);
      if (!updated || !updated.length) return json({ error: 'This request was already handled.' }, 409);
      const r = updated[0];
      const es = r.preferred_language === 'es';
      await notify([{
        recipient_id: r.user_id, audience: 'cleaner', type: 'bid_request',
        title: es ? 'Solicitud de propiedad no aprobada' : 'Property request not approved',
        body: es ? `${r.property_name} no se abrirá para ofertas por ahora.${note ? ' ' + note : ''}` : `${r.property_name} will not be opened for bids right now.${note ? ' ' + note : ''}`,
        subject_user_id: r.user_id, ref_id: null,
      }]);
      return json({ success: true });
    }

    // ---- Prospects: potential properties that have been quoted but are not onboarded yet ----

    if (action === 'list_prospects') {
      const { data: prospects, error } = await propDb.from('bid_prospects').select('*').order('created_at', { ascending: false });
      if (error) return json({ error: error.message }, 500);
      const list = prospects || [];
      const ids = list.map((x: any) => x.id);
      const listingsByProspect: Record<string, any[]> = {};
      const pendingByListing: Record<string, number> = {};
      if (ids.length) {
        const { data: ls } = await propDb.from('bid_listings')
          .select('id, prospect_id, status, target_payout_min, target_payout_max, awarded_amount, created_at')
          .in('prospect_id', ids).order('created_at', { ascending: false });
        for (const l of (ls || [])) (listingsByProspect[l.prospect_id] ||= []).push(l);
        const listingIds = (ls || []).map((l: any) => l.id);
        if (listingIds.length) {
          const { data: pend } = await own.from('bids').select('listing_id').in('listing_id', listingIds).eq('status', 'pending');
          for (const b of (pend || [])) pendingByListing[b.listing_id] = (pendingByListing[b.listing_id] || 0) + 1;
        }
      }
      const matchedIds = list.map((x: any) => x.matched_property_id).filter(Boolean);
      let matchedById: Record<string, any> = {};
      if (matchedIds.length) {
        const { data: props } = await propDb.from('properties').select('id, property_id, name').in('id', matchedIds);
        matchedById = Object.fromEntries((props || []).map((x: any) => [x.id, x]));
      }
      return json({
        prospects: list.map((x: any) => {
          const ls = (listingsByProspect[x.id] || []).map((l: any) => ({ ...l, pending_bids: pendingByListing[l.id] || 0 }));
          return {
            ...x,
            listings: ls,
            open_listing_id: (ls.find((l: any) => l.status === 'open') || {}).id ?? null,
            pending_bids: ls.reduce((n: number, l: any) => n + l.pending_bids, 0),
            matched_property: x.matched_property_id ? matchedById[x.matched_property_id] || null : null,
          };
        }),
      });
    }

    if (action === 'save_prospect') {
      const name = text(p.name, 200);
      if (!name || name.length < 2) return bad('A name is required.');
      const bedrooms = whole(p.bedrooms, 0, 50);
      const sqft = whole(p.square_footage, 1, 100000);
      const bathsRaw = p.bathrooms === '' || p.bathrooms === null || p.bathrooms === undefined ? null : Number(p.bathrooms);
      if (Number.isNaN(bedrooms) || Number.isNaN(sqft)) return bad('Bedrooms and square footage must be whole numbers.');
      if (bathsRaw !== null && (!Number.isFinite(bathsRaw) || bathsRaw < 0 || bathsRaw > 50 || (bathsRaw * 2) % 1 !== 0)) return bad('Bathrooms must be a whole or half number.');
      const link = httpUrl(p.listing_link);
      if (link === false) return bad('The listing link must start with http:// or https://.');
      const fields = {
        name,
        address: text(p.address, 300),
        city: text(p.city, 100),
        state: text(p.state, 50),
        zip_code: text(p.zip_code, 20),
        market: text(p.market, 100),
        property_type: text(p.property_type, 100),
        bedrooms,
        bathrooms: bathsRaw,
        square_footage: sqft,
        listing_link: link,
        internal_notes: text(p.internal_notes, 2000),
        updated_at: new Date().toISOString(),
      };

      if (!p.id) {
        const { data: created, error } = await propDb.from('bid_prospects').insert({ ...fields, created_by: createdBy }).select('id').single();
        if (error) return json({ error: error.message }, 500);
        return json({ success: true, id: created.id });
      }

      if (!UUID.test(String(p.id))) return bad('Invalid prospect.');
      const { data: current } = await propDb.from('bid_prospects').select('id, status').eq('id', p.id).maybeSingle();
      if (!current) return bad('Prospect not found.', 404);
      // Only potential and dropped are set by hand; bidding, awarded and onboarded follow the listing and the link step.
      let status = current.status;
      if (p.status !== undefined && p.status !== current.status) {
        if (!['potential', 'dropped'].includes(String(p.status))) return bad('That status is set automatically.');
        if (!['potential', 'dropped'].includes(current.status)) return json({ error: 'This prospect is in use. Cancel its listing first.' }, 409);
        status = String(p.status);
      }
      const { error } = await propDb.from('bid_prospects').update({ ...fields, status }).eq('id', p.id);
      if (error) return json({ error: error.message }, 500);
      return json({ success: true, id: p.id });
    }

    if (action === 'create_prospect_listing') {
      const { prospect_id, notes_for_cleaners } = p;
      if (!UUID.test(String(prospect_id))) return bad('prospect_id is required.');
      const range = payoutPair(p.target_payout_min, p.target_payout_max);
      if (typeof range === 'string') return bad(range);
      const { data: prospect } = await propDb.from('bid_prospects').select('id, status, matched_property_id').eq('id', prospect_id).maybeSingle();
      if (!prospect) return bad('Prospect not found.', 404);
      if (prospect.matched_property_id) return json({ error: 'This prospect is already linked to a property. List the property instead.' }, 409);
      if (prospect.status !== 'potential') return json({ error: 'Only a potential property can be put up for bid.' }, 409);
      const { data: open } = await propDb.from('bid_listings').select('id').eq('prospect_id', prospect_id).eq('status', 'open').limit(1);
      if (open && open.length) return json({ error: 'This prospect already has an open bid listing.' }, 409);

      const { error } = await propDb.from('bid_listings').insert({
        property_id: null,
        prospect_id,
        target_payout_min: range.min,
        target_payout_max: range.max,
        notes_for_cleaners: text(notes_for_cleaners, 1000),
        created_by: createdBy,
      });
      if (error) return json({ error: error.message }, 500);
      const warnings: string[] = [];
      const { error: sErr } = await propDb.from('bid_prospects').update({ status: 'bidding', updated_at: new Date().toISOString() }).eq('id', prospect_id);
      if (sErr) { console.error('bids-admin prospect status failed:', sErr.message); warnings.push('prospect_status_not_updated'); }
      return withWarnings(warnings);
    }

    if (action === 'link_prospect') {
      const { prospect_id, property_id } = p;
      if (!UUID.test(String(prospect_id)) || !UUID.test(String(property_id))) return bad('prospect_id and property_id are required.');
      const { data, error } = await propDb.rpc('link_prospect_to_property', { p_prospect_id: prospect_id, p_property_id: property_id });
      if (error) return json({ error: error.message }, 409);
      console.log(`bids-admin link_prospect by=${eventActor} prospect=${prospect_id} property=${property_id} pricing_updated=${data?.pricing_updated}`);
      return json({ success: true, pricing_updated: Boolean(data?.pricing_updated), payout: data?.payout ?? null });
    }

    return bad('Unknown action.');
  } catch (err) {
    console.error('bids-admin error:', String(err));
    return json({ error: String(err) }, 500);
  }
});
