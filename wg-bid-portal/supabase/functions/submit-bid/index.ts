// submit-bid: the cleaner side of the bid portal. Validates input, checks the listing is open in the hub, inserts the bid
// and an audit event.
// Identity: a signed-in cleaner (Supabase Auth session token in the Authorization header) is stored with their users.id and
//   identity_verified = true; name and email come from their account, never from the request.
//   Bids without a session are stored unverified until the REQUIRE_SIGN_IN secret is set to "true" at the cutover.
//   Staff can also sign in with a property database (hub) login (header x-wg-auth-source: hub). Those accounts can open
//   the admin area but cannot place bids.
// Actions: {action:"me"} returns the signed-in user's name, email, phone, Teammate ID, whether they can open the admin
//   dashboard (can_admin), what they may do there (permissions) and, for admin-capable accounts, the pending request count.
//   {action:"lookup_properties"} finds hub properties by name, ID or city for a request (signed in, minimal fields).
//   {action:"request_listing"} asks the team to put a hub property that is not on the board up for bid.
//   {action:"my_requests"} lists the signed-in cleaner's own requests.
//   Any other request submits a bid, on a property listing or on a prospect listing.
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (this project), PROPDB_URL, PROPDB_SERVICE_ROLE_KEY (hub),
//          ALLOWED_ORIGIN (the Netlify site origin, or a comma-separated list; falls back to * until set; deploy previews
//          of the wg-bid-portal Netlify site are always allowed), REQUIRE_SIGN_IN (optional).
// Deploy with verify_jwt = false (the function does its own authentication).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { bearerToken, type HubMe, type Me, resolveActor, resolveHubActor } from "./actor.ts";
import { permsFor } from "./perms.ts";

const allowedOrigin = Deno.env.get("ALLOWED_ORIGIN") || "*";
const PREVIEW_ORIGIN = /^https:\/\/[a-z0-9-]+--wg-bid-portal\.netlify\.app$/i;

// The configured origin or origins, plus Netlify deploy previews and branch deploys of this one site (so a feature branch
// can be tested before it is merged). Any other origin is answered with the first configured one, which the browser refuses.
function corsFor(req: Request) {
  let allow = allowedOrigin;
  if (allowedOrigin !== "*") {
    const list = allowedOrigin.split(",").map((s) => s.trim()).filter(Boolean);
    const origin = req.headers.get("origin") || "";
    allow = list.includes(origin) || PREVIEW_ORIGIN.test(origin) ? origin : list[0] || "";
  }
  return {
    "Access-Control-Allow-Origin": allow,
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-wg-auth-source",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_PENDING_REQUESTS = 10;

function normalizePhone(raw: string | null | undefined): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits.length >= 10 ? `+${digits}` : null;
}

// Text that goes into a PostgREST or() filter: commas, parentheses and wildcards would change the filter.
const cleanTerm = (v: unknown) => String(v ?? "").replace(/[,()%*\\"'`;:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

// True only for a signed-in user's access token; the project's anon key, or no header, is not a sign-in.
// The claims are read here without being trusted: resolveActor still verifies the token with Auth.
function hasUserToken(req: Request): boolean {
  const part = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") || "")?.[1]?.split(".")[1];
  if (!part) return false;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "=")));
    return claims?.role === "authenticated" && Boolean(claims?.sub);
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request) => {
  const cors = corsFor(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  const fail = (status: number, code: string, error: string) => json({ error, code }, status);

  if (req.method === "OPTIONS") return new Response("ok", { status: 200, headers: cors });
  if (req.method !== "POST") return fail(405, "method", "Method not allowed");

  try {
    const b = await req.json().catch(() => null);
    if (!b || typeof b !== "object") return fail(400, "generic", "Invalid request.");

    const own = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const propKey = Deno.env.get("PROPDB_SERVICE_ROLE_KEY");
    const hub = propKey
      ? createClient(Deno.env.get("PROPDB_URL") || "https://rqdnzhnjkxkmjafupzmu.supabase.co", propKey, { auth: { persistSession: false } })
      : null;

    // A request that carries a user token is never downgraded to a guest bid.
    let me: Me | null = null;
    let hubMe: HubMe | null = null;
    if (hasUserToken(req)) {
      if (req.headers.get("x-wg-auth-source") === "hub") {
        if (!hub) return fail(500, "generic", "Server misconfigured.");
        const h = await resolveHubActor(hub, bearerToken(req) || "", "submit-bid");
        if (!h.me) {
          return h.reason === "no_hub_role"
            ? fail(403, "no_access", "This login is not set up for the bid portal.")
            : fail(401, "session_expired", "Your session has ended. Sign in again.");
        }
        hubMe = h.me;
      } else {
        const who = await resolveActor(own, req, null, ["phone", "teammate_id"], "submit-bid");
        if (who.me) {
          me = who.me;
        } else if (who.reason === "inactive") {
          return fail(403, "account_inactive", "This account is inactive.");
        } else {
          // Not a cleaner portal session; it may be a hub login sent without the header.
          const h = hub ? await resolveHubActor(hub, bearerToken(req) || "") : { reason: "invalid_token" };
          if ("me" in h && h.me) hubMe = h.me;
          else return fail(401, "session_expired", "Your session has ended. Sign in again.");
        }
      }
    }

    if (b.action === "me") {
      if (hubMe) {
        const permissions = permsFor("hub", hubMe.role);
        if (!permissions.length) return fail(403, "no_access", "This login is not set up for the bid portal.");
        const pending = permissions.includes("requests") ? await pendingRequests(own) : null;
        return json({
          user: {
            name: hubMe.name, email: hubMe.email, phone: null, teammate_id: null,
            can_admin: true, permissions, source: "hub", pending_requests: pending,
          },
        });
      }
      if (!me) return fail(401, "sign_in_required", "Sign in first.");
      // can_admin only decides whether the page shows the Admin option. It follows the same table bids-admin enforces,
      // and bids-admin still checks the caller on every request.
      const permissions = permsFor("portal", me.role);
      const pending = permissions.includes("requests") ? await pendingRequests(own) : null;
      return json({
        user: {
          name: me.name, email: me.email, phone: me.phone ?? null, teammate_id: me.teammate_id ?? null,
          can_admin: permissions.length > 0, permissions, source: "portal", pending_requests: pending,
        },
      });
    }

    if (hubMe) return fail(403, "staff_cannot_bid", "Staff logins cannot place bids. Use a cleaner account to bid.");

    // ---- Requests for properties that are in the hub but not on the board ----

    if (b.action === "lookup_properties") {
      if (!me) return fail(401, "sign_in_required", "Sign in first.");
      if (!hub) return fail(500, "generic", "Server misconfigured.");
      const q = cleanTerm(b.query);
      if (q.length < 3) return json({ results: [] });
      // Name, property ID or city only. Street addresses are not searchable or returned here.
      const { data: props, error } = await hub.from("properties")
        .select("id, property_id, name, city, state, zone_id")
        .is("deleted_at", null).eq("status", "active")
        .or(`name.ilike.%${q}%,property_id.ilike.%${q}%,city.ilike.%${q}%`)
        .order("name").limit(15);
      if (error) return fail(500, "generic", "Could not search properties.");
      const rows = props || [];
      if (!rows.length) return json({ results: [] });

      const ids = rows.map((r: any) => r.id);
      const zoneIds = [...new Set(rows.map((r: any) => r.zone_id).filter(Boolean))];
      const [{ data: open }, { data: zones }, { data: mine }] = await Promise.all([
        hub.from("bid_listings").select("property_id").eq("status", "open").in("property_id", ids),
        zoneIds.length ? hub.from("zones").select("id, market_name").in("id", zoneIds) : Promise.resolve({ data: [] as any[] }),
        own.from("bid_requests").select("hub_property_id").eq("user_id", me.id).eq("status", "pending").in("hub_property_id", ids),
      ]);
      const openSet = new Set((open || []).map((o: any) => o.property_id));
      const requestedSet = new Set((mine || []).map((m: any) => m.hub_property_id));
      const marketByZone = Object.fromEntries((zones || []).map((z: any) => [z.id, z.market_name]));
      return json({
        results: rows.map((r: any) => ({
          id: r.id, code: r.property_id, name: r.name, city: r.city, state: r.state,
          market: marketByZone[r.zone_id] ?? null,
          on_board: openSet.has(r.id), requested: requestedSet.has(r.id),
        })),
      });
    }

    if (b.action === "request_listing") {
      if (!me) return fail(401, "sign_in_required", "Sign in first.");
      if (!hub) return fail(500, "generic", "Server misconfigured.");
      if (!UUID.test(String(b.property_id))) return fail(400, "generic", "Invalid property.");
      const amountRaw = b.amount === "" || b.amount === null || b.amount === undefined ? null : Number(b.amount);
      if (amountRaw !== null && (!Number.isInteger(amountRaw) || amountRaw <= 0 || amountRaw > 100000)) return fail(400, "generic", "Amount must be a whole-dollar amount.");
      const notes = b.notes ? String(b.notes).trim().slice(0, 1000) : null;
      const typedPhone = normalizePhone(b.cleaner_phone);
      if (b.cleaner_phone && !typedPhone) return fail(400, "generic", "Invalid phone.");
      const phone = typedPhone ?? normalizePhone(me.phone);
      if (!me.email && !phone) return fail(400, "generic", "A phone number or email is required.");
      const language = b.language === "es" ? "es" : "en";

      const { data: prop } = await hub.from("properties").select("id, property_id, name, status, deleted_at, zone_id").eq("id", b.property_id).maybeSingle();
      if (!prop || prop.deleted_at || prop.status !== "active") return fail(404, "property_not_found", "That property was not found.");
      const { data: open } = await hub.from("bid_listings").select("id").eq("property_id", prop.id).eq("status", "open").limit(1);
      if (open && open.length) return fail(409, "already_listed", "This property is already open for bids.");

      const { count } = await own.from("bid_requests").select("id", { count: "exact", head: true }).eq("user_id", me.id).eq("status", "pending");
      if ((count ?? 0) >= MAX_PENDING_REQUESTS) return fail(429, "too_many_requests", "Too many open requests.");

      let market: string | null = null;
      if (prop.zone_id) {
        const { data: zone } = await hub.from("zones").select("market_name").eq("id", prop.zone_id).maybeSingle();
        market = zone?.market_name ?? null;
      }

      const { data: created, error: iErr } = await own.from("bid_requests").insert({
        user_id: me.id,
        hub_property_id: prop.id,
        property_code: prop.property_id ?? null,
        property_name: prop.name,
        market,
        requested_amount: amountRaw,
        notes,
        cleaner_name: String(me.name ?? "").trim().slice(0, 120) || "Cleaner",
        cleaner_phone: phone,
        cleaner_email: me.email ? String(me.email).toLowerCase() : null,
        preferred_language: language,
      }).select("id").single();
      if (iErr) {
        if ((iErr as { code?: string }).code === "23505") return fail(409, "duplicate_request", "You already asked for this property.");
        console.error("submit-bid request insert failed:", iErr.message);
        return fail(500, "generic", "Could not save the request.");
      }

      // Tell the admins in the cleaner portal bell. Best-effort: the request is already saved and shows in the admin queue.
      const { data: admins } = await own.from("users").select("id, status").eq("role", "admin");
      const rows = (admins || [])
        .filter((a: any) => (a.status || "active") !== "inactive")
        .map((a: any) => ({
          recipient_id: a.id, audience: "admin", type: "bid_request",
          title: `Bid request: ${prop.name}`,
          body: `${me!.name ?? "A cleaner"} asked for ${prop.name}${prop.property_id ? ` (${prop.property_id})` : ""} to be opened for bids.`,
          subject_user_id: me!.id, ref_id: null,
        }));
      if (rows.length) {
        const { error: nErr } = await own.from("notifications").insert(rows);
        if (nErr) console.error("submit-bid request notification failed:", nErr.message);
      }
      return json({ success: true, request_id: created.id });
    }

    if (b.action === "my_requests") {
      if (!me) return fail(401, "sign_in_required", "Sign in first.");
      const { data, error } = await own.from("bid_requests")
        .select("id, property_code, property_name, status, requested_amount, decision_note, created_at, decided_at")
        .eq("user_id", me.id).order("created_at", { ascending: false }).limit(20);
      if (error) return fail(500, "generic", "Could not load your requests.");
      return json({ requests: data || [] });
    }

    // ---- Bids ----

    if (!me && Deno.env.get("REQUIRE_SIGN_IN") === "true") return fail(401, "sign_in_required", "Sign in to place a bid.");

    const name = String((me ? me.name : b.cleaner_name) ?? "").trim().slice(0, 121);
    const rawEmail = me ? me.email : b.cleaner_email;
    const email = rawEmail ? String(rawEmail).trim().toLowerCase() : null;
    const typedPhone = normalizePhone(b.cleaner_phone);
    const phone = typedPhone ?? (me ? normalizePhone(me.phone) : null);
    const amount = Number(b.bid_amount);
    const notes = b.notes ? String(b.notes).trim().slice(0, 1000) : null;
    const language = b.language === "es" ? "es" : "en";

    // A listing is for a property, or for a prospect that has no property yet.
    const forProspect = Boolean(b.prospect_id) && !b.property_id;
    if (!UUID.test(String(b.listing_id)) || !UUID.test(String(forProspect ? b.prospect_id : b.property_id))) return fail(400, "generic", "Invalid listing.");
    if (name.length < 2 || name.length > 120) return fail(400, "generic", "Name is required.");
    if (!email && !phone) return fail(400, "generic", "A phone number or email is required.");
    if (!me && email && !EMAIL.test(email)) return fail(400, "generic", "Invalid email.");
    if (b.cleaner_phone && !typedPhone) return fail(400, "generic", "Invalid phone.");
    if (!Number.isInteger(amount) || amount <= 0 || amount > 100000) return fail(400, "generic", "Bid must be a whole-dollar amount.");

    // The listing must still be open in the hub, and the property (or prospect) must match it.
    if (!hub) return fail(500, "generic", "Server misconfigured.");
    const { data: listing, error: lErr } = await hub
      .from("bid_listings").select("id, property_id, prospect_id, status").eq("id", b.listing_id).maybeSingle();
    if (lErr) return fail(500, "generic", "Could not check the listing.");
    const targetMatches = listing && (listing.property_id
      ? !forProspect && listing.property_id === b.property_id
      : forProspect && listing.prospect_id === b.prospect_id);
    if (!listing || listing.status !== "open" || !targetMatches) {
      return fail(409, "listing_closed", "This listing is no longer open.");
    }

    // One pending bid per signed-in cleaner per listing, even if their phone or email changed since the first.
    if (me) {
      const { data: mine, error: mErr } = await own.from("bids")
        .select("id").eq("listing_id", listing.id).eq("user_id", me.id).eq("status", "pending").limit(1);
      if (mErr) return fail(500, "generic", "Could not check your bids.");
      if (mine && mine.length) return fail(409, "duplicate_bid", "A pending bid already exists.");
    }

    const { data: bid, error: iErr } = await own.from("bids").insert({
      user_id: me ? me.id : null,
      listing_id: listing.id,
      property_id: listing.property_id,
      prospect_id: listing.property_id ? null : listing.prospect_id,
      bid_amount: amount,
      notes,
      cleaner_name: name,
      cleaner_email: email,
      cleaner_phone: phone,
      preferred_language: language,
      identity_verified: Boolean(me),
    }).select("id").single();

    if (iErr) {
      // 23505 = unique violation: this contact already has a pending bid on the listing.
      if ((iErr as { code?: string }).code === "23505") return fail(409, "duplicate_bid", "A pending bid already exists.");
      console.error("submit-bid insert failed:", iErr.message);
      return fail(500, "generic", "Could not save the bid.");
    }

    const { error: eErr } = await own.from("bid_events").insert({
      bid_id: bid.id, listing_id: listing.id, event: "submitted", actor: me ? String(me.id) : "guest",
      detail: {
        amount, language, has_email: Boolean(email), has_phone: Boolean(phone),
        ...(me ? { actor_name: me.name, actor_role: me.role, via: "token" } : {}),
      },
    });
    if (eErr) console.error("submit-bid bid_events insert failed:", eErr.message);

    return json({ success: true, bid_id: bid.id });
  } catch (err) {
    console.error("submit-bid error:", String(err));
    return fail(500, "generic", "Unexpected error.");
  }
});

// Requests waiting for the team, for the badge on the Admin option.
async function pendingRequests(own: any): Promise<number | null> {
  const { count, error } = await own.from("bid_requests").select("id", { count: "exact", head: true }).eq("status", "pending");
  if (error) {
    console.error("submit-bid pending request count failed:", error.message);
    return null;
  }
  return count ?? 0;
}
