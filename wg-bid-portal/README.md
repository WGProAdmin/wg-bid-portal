# Well & Good Bid Portal (Vite rebuild)

React 18 + Vite, Supabase, lucide-react, Netlify with git deploys. Replaces the single-file Firebase `index.html`.

Status (Dec 22, 2026): board with search, cleaner sign-in, staff sign-in with property database logins, admin dashboard, bid history, property requests and potential properties are built. Backend pieces are applied and deployed. Cleaner go-live is Dec 29.

## Run it

```
npm install
# create .env with VITE_HUB_URL, VITE_HUB_ANON_KEY, VITE_PORTAL_URL, VITE_PORTAL_ANON_KEY,
# (anon keys are public by design); optional VITE_CLEANER_PORTAL_URL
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
| Sign-in (office staff) | property database Auth, same form | Email and password already used in the property database. Tried only after the cleaner portal sign-in fails for an email. The page sends `x-wg-auth-source: hub` and the functions check the login against hub `user_roles` |
| Submit a bid | cleaner portal Edge Function `submit-bid` | cleaner's Auth token; identity taken from the account. Staff-only logins cannot bid |
| Find a property that is not on the board, ask for it | `submit-bid` actions `lookup_properties`, `request_listing`, `my_requests`; table `bid_requests` (cleaner portal project) | cleaner's Auth token. Lookup shows name, property ID, city only |
| Admin list, approve, deny, create and cancel listing, history | cleaner portal Edge Function `bids-admin` | Supabase Auth token, checked per action against `perms.ts` |
| Request queue (put on board, decline) | `bids-admin` actions `list_requests`, `list_from_request`, `decline_request` | `requests` permission |
| Potential properties (quoted, not onboarded) | hub table `bid_prospects`; `bids-admin` actions `list_prospects`, `save_prospect`, `create_prospect_listing`, `link_prospect` | `prospects` permission; linking needs `decide` |
| Approved payout into pricing | hub RPC `approve_bid_listing`, called by `bids-admin` | service role only |
| Approved payout on a potential property | hub RPC `approve_prospect_listing` fills the listing and records the payout on the prospect. Pricing is written later by `link_prospect_to_property` | service role only |

Who can do what (`supabase/functions/*/perms.ts`, kept identical in both functions):

| Sign-in | View | Add and cancel listings | Potential properties | Requests | Approve, deny, link |
|---|---|---|---|---|---|
| Cleaner portal admin or regional director | yes | yes | yes | yes | yes |
| Property database admin | yes | yes | yes | yes | yes |
| Property database onboarding | yes | yes | yes | yes | no |
| Property database operations or team | no access | | | | |

Accounts that cannot approve do not see cleaner phone numbers or emails.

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
| Monday.com unlisted property banner | Replaced by Request a Property on the board: cleaners search the database, the team gets a queue in Admin |
| Prospect list (potential properties) | Admin tab Potential Properties; the 25 Firebase prospects were carried over |
| Spanish labels under English labels | Full EN/ES toggle, every string in `src/i18n` |

## Backend (in `supabase/`)

1. `migrations/20261104_bids_contact_audit.sql`: contact columns, one approved bid per listing, one pending bid per contact per listing, `bid_events` audit table. Applied.
2. `functions/submit-bid`: deployed with `verify_jwt = false`. `ALLOWED_ORIGIN` is the Netlify origin (a comma-separated list works); Netlify deploy previews of this site (`https://<name>--wg-bid-portal.netlify.app`) are also allowed.
3. `functions/bids-admin`: deployed with `verify_jwt = false`, with the shared `actor.ts` and `perms.ts`. Keep those two files identical in both functions.
4. `migrations/20261222_hub_prospects.sql` (hub project): `bid_prospects`, prospect listings on `bid_listings`, `bid_board` with `prospect_id` and `is_prospect`, RPCs `approve_prospect_listing` and `link_prospect_to_property`. Applied.
5. `migrations/20261222_portal_bid_requests.sql` (cleaner portal project): `bid_requests`, nullable `bids.property_id` with `prospect_id`. Applied.

## Decisions

- The board shows street address and property code so a property can be picked out quickly.
- Bidding requires a cleaner portal login. People without one contact Well & Good.
- A property request notifies cleaner portal admins in the bell; hub-only staff see the count on the Admin option and in the Requests tab. There are no emails.
- A cleaner can have 10 requests waiting at once.
- A bid on a potential property does not change pricing. Link the potential property to its property after onboarding and the awarded payout is written to `pricing.contractor_payout`.

## Brand

Palette, type and no-gradient rules are tokens in `src/styles/brand.css`. Errors use an icon and message in Midnight with a True Blue marker, since the brand palette has no error color.
