-- APPLIED to wg-cleaner-portal (dmpnrlkobecovlpgcsdg) on 2026-12-22.
-- Cleaner requests to put a property that is in the hub, but not on the board, up for bid.
-- Service role only (RLS on, no policies, no anon or authenticated grants), same as bids.
-- bids can now point at a prospect instead of a property (property_id null, prospect_id set).

create table if not exists public.bid_requests (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.users(id),
  hub_property_id uuid not null,
  property_code text,
  property_name text not null,
  market text,
  requested_amount integer check (requested_amount is null or (requested_amount > 0 and requested_amount <= 100000)),
  notes text check (notes is null or char_length(notes) <= 1000),
  cleaner_name text not null,
  cleaner_phone text,
  cleaner_email text,
  preferred_language text check (preferred_language in ('en', 'es')),
  status text not null default 'pending' check (status in ('pending', 'listed', 'declined')),
  listing_id uuid,
  decided_by text references public.users(id),
  decided_by_name text,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists bid_requests_one_pending_per_user_property on public.bid_requests (user_id, hub_property_id) where status = 'pending';
create index if not exists bid_requests_status_idx on public.bid_requests (status, created_at desc);
create index if not exists bid_requests_hub_property_idx on public.bid_requests (hub_property_id);
create index if not exists bid_requests_decided_by_idx on public.bid_requests (decided_by);

alter table public.bid_requests enable row level security;
revoke all on public.bid_requests from public, anon, authenticated;
grant all on public.bid_requests to service_role;

alter table public.bids alter column property_id drop not null;
alter table public.bids add column if not exists prospect_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bids_has_target') then
    alter table public.bids add constraint bids_has_target check (property_id is not null or prospect_id is not null);
  end if;
end $$;
create index if not exists bids_prospect_id_idx on public.bids (prospect_id) where prospect_id is not null;
