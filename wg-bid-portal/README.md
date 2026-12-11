# Well & Good Bid Portal (Vite rebuild)

React 18 + Vite, Supabase, lucide-react, Netlify with git deploys. Replaces the single-file Firebase `index.html`.

Status (Dec 8, 2026): board, cleaner sign-in, admin dashboard and bid history are built. Backend pieces are applied and deployed.

## Run it

```
npm install
# create .env with VITE_HUB_URL, VITE_HUB_ANON_KEY, VITE_PORTAL_URL, VITE_PORTAL_ANON_KEY,
# VITE_UNLISTED_FORM_URL (anon keys are public by design); optional VITE_CLEANER_PORTAL_URL
npm run dev
```

## Deploy

Netlify builds from git (`netlify.toml`). The Firebase site stays live until cutover.

At cutover set the `REQUIRE_SIGN_IN` secret to `true` on the cleaner portal project, so `submit-bid` refuses bids without a sign-in.

## How the data flows

| Need | Source | Access |
|---|---|---|
| Open listings, payout range, beds, baths, zone, listing link | hub view `bid_board` | anon read |
| Sign-in (cleaners, regional directors, admins) | cleaner portal Edge Function `auth-login` | Teammate ID or email, plus password. One form; the Admin option appears only when `submit-bid` `me` reports `can_admin` |
| Submit a bid | cleaner portal Edge Function `submit-bid` | cleaner's Auth token; identity taken from the account |
| Admin list, approve, deny, create and cancel listing, history | cleaner portal Edge Function `bids-admin` | Supabase Auth token (admin or regional director) |
| Approved payout into pricing | hub RPC `approve_bid_listing`, called by `bids-admin` | service role only |

The portal keeps no property data of its own. Markets come from `bid_board.market_name`.

## Parity with the Firebase portal

| Firebase feature | Rebuild |
|---|---|
| Property cards, location filter | Board page, market filter from the hub |
| Bid form (free-text name, amount) | Sign-in, then phone, whole-dollar amount, notes |
| Admin approve and deny | Approve fills the listing and denies the rest; one approval per listing, enforced in the database |
| Admin password / Firebase Auth | The same sign-in as cleaners (Supabase Auth, cleaner portal project) |
| Export Backup | CSV with contact fields and decision audit columns, plus JSON backup |
| Add property, edit property, bulk CSV upload, location manager | Retired: properties and markets live in the hub. Admins add a listing for an existing hub property |
| Monday.com unlisted property banner | Kept, new-tab link |
| Spanish labels under English labels | Full EN/ES toggle, every string in `src/i18n` |

## Backend (in `supabase/`)

1. `migrations/20261104_bids_contact_audit.sql`: contact columns, one approved bid per listing, one pending bid per contact per listing, `bid_events` audit table. Applied.
2. `functions/submit-bid`: deployed with `verify_jwt = false`. `ALLOWED_ORIGIN` is the Netlify origin, so test on that URL; deploy previews are blocked.
3. `bids-admin`: lives with the cleaner portal functions.

## Decisions

- The board shows street address and property code so a property can be picked out quickly.
- Bidding requires a cleaner portal login. People without one use the unlisted property form or contact Well & Good.

## Brand

Palette, type and no-gradient rules are tokens in `src/styles/brand.css`. Errors use an icon and message in Midnight with a True Blue marker, since the brand palette has no error color.
