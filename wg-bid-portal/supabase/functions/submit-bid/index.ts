// submit-bid: cleaner bid form. Validates input, checks the listing is open in the hub, inserts the bid and an audit event.
// Identity: a signed-in cleaner (Supabase Auth session token in the Authorization header) is stored with their users.id and
//   identity_verified = true; name and email come from their account, never from the request.
//   Bids without a session are stored unverified until the REQUIRE_SIGN_IN secret is set to "true" at the cutover.
// Actions: {action:"me"} returns the signed-in user's name, email, phone, Teammate ID and whether they can open the admin
//   dashboard (can_admin). Any other request submits a bid.
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (this project), PROPDB_URL, PROPDB_SERVICE_ROLE_KEY (hub),
//          ALLOWED_ORIGIN (the Netlify site origin; falls back to * until set), REQUIRE_SIGN_IN (optional).
// Deploy with verify_jwt = false (the function does its own authentication).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { type Me, resolveActor } from "./actor.ts";

const allowedOrigin = Deno.env.get("ALLOWED_ORIGIN") || "*";
const cors = {
  "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (status: number, code: string, error: string) => json({ error, code }, status);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normalizePhone(raw: string | null | undefined): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits.length >= 10 ? `+${digits}` : null;
}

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
  if (req.method === "OPTIONS") return new Response("ok", { status: 200, headers: cors });
  if (req.method !== "POST") return fail(405, "method", "Method not allowed");

  try {
    const b = await req.json().catch(() => null);
    if (!b || typeof b !== "object") return fail(400, "generic", "Invalid request.");

    const own = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

    // A request that carries a user token is never downgraded to a guest bid.
    let me: Me | null = null;
    if (hasUserToken(req)) {
      const who = await resolveActor(own, req, null, ["phone", "teammate_id"], "submit-bid");
      if (!who.me) {
        return who.reason === "inactive"
          ? fail(403, "account_inactive", "This account is inactive.")
          : fail(401, "session_expired", "Your session has ended. Sign in again.");
      }
      me = who.me;
    }

    if (b.action === "me") {
      if (!me) return fail(401, "sign_in_required", "Sign in first.");
      // can_admin only decides whether the page shows the Admin option. It lists the same roles bids-admin accepts, and
      // bids-admin still checks the caller on every request.
      const can_admin = ["admin", "teamlead"].includes(me.role);
      return json({ user: { name: me.name, email: me.email, phone: me.phone ?? null, teammate_id: me.teammate_id ?? null, can_admin } });
    }

    if (!me && Deno.env.get("REQUIRE_SIGN_IN") === "true") return fail(401, "sign_in_required", "Sign in to place a bid.");

    const name = String((me ? me.name : b.cleaner_name) ?? "").trim().slice(0, 121);
    const rawEmail = me ? me.email : b.cleaner_email;
    const email = rawEmail ? String(rawEmail).trim().toLowerCase() : null;
    const typedPhone = normalizePhone(b.cleaner_phone);
    const phone = typedPhone ?? (me ? normalizePhone(me.phone) : null);
    const amount = Number(b.bid_amount);
    const notes = b.notes ? String(b.notes).trim().slice(0, 1000) : null;
    const language = b.language === "es" ? "es" : "en";

    if (!UUID.test(String(b.listing_id)) || !UUID.test(String(b.property_id))) return fail(400, "generic", "Invalid listing.");
    if (name.length < 2 || name.length > 120) return fail(400, "generic", "Name is required.");
    if (!email && !phone) return fail(400, "generic", "A phone number or email is required.");
    if (!me && email && !EMAIL.test(email)) return fail(400, "generic", "Invalid email.");
    if (b.cleaner_phone && !typedPhone) return fail(400, "generic", "Invalid phone.");
    if (!Number.isInteger(amount) || amount <= 0 || amount > 100000) return fail(400, "generic", "Bid must be a whole-dollar amount.");

    // The listing must still be open in the hub, and the property must match it.
    const propKey = Deno.env.get("PROPDB_SERVICE_ROLE_KEY");
    if (!propKey) return fail(500, "generic", "Server misconfigured.");
    const hub = createClient(Deno.env.get("PROPDB_URL") || "https://rqdnzhnjkxkmjafupzmu.supabase.co", propKey, { auth: { persistSession: false } });
    const { data: listing, error: lErr } = await hub
      .from("bid_listings").select("id, property_id, status").eq("id", b.listing_id).maybeSingle();
    if (lErr) return fail(500, "generic", "Could not check the listing.");
    if (!listing || listing.status !== "open" || listing.property_id !== b.property_id) {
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
