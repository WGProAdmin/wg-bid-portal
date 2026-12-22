-- APPLIED to wg-property-database (rqdnzhnjkxkmjafupzmu) on 2026-12-22.
-- Potential properties (quoted, not yet onboarded) that can be put up for bid before they exist in `properties`.
-- Additive: bid_listings.property_id becomes nullable and gains prospect_id; bid_board gains two trailing columns.
-- Approving a prospect listing never touches pricing. Linking the prospect to its property after onboarding does.

-- 1) Prospects
create table if not exists public.bid_prospects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 200),
  address text,
  city text,
  state text,
  zip_code text,
  market text,
  property_type text,
  bedrooms integer check (bedrooms is null or bedrooms >= 0),
  bathrooms numeric check (bathrooms is null or bathrooms >= 0),
  square_footage integer check (square_footage is null or square_footage > 0),
  listing_link text,
  internal_notes text, -- quote context for staff; never exposed on the board
  status text not null default 'potential' check (status in ('potential', 'bidding', 'awarded', 'onboarded', 'dropped')),
  awarded_payout numeric,
  awarded_user_id text,
  matched_property_id uuid references public.properties(id),
  source_archive_id uuid unique references public.bid_prospect_archive(id),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists bid_prospects_one_per_property on public.bid_prospects (matched_property_id) where matched_property_id is not null;
create index if not exists bid_prospects_status_idx on public.bid_prospects (status);
create index if not exists bid_prospects_created_by_idx on public.bid_prospects (created_by);

alter table public.bid_prospects enable row level security;
revoke all on public.bid_prospects from public, anon;
grant select, insert, update, delete on public.bid_prospects to authenticated;
grant all on public.bid_prospects to service_role;

drop policy if exists bid_prospects_select on public.bid_prospects;
drop policy if exists bid_prospects_insert on public.bid_prospects;
drop policy if exists bid_prospects_update on public.bid_prospects;
drop policy if exists bid_prospects_delete on public.bid_prospects;
create policy bid_prospects_select on public.bid_prospects for select to authenticated using (private.can_read_domain());
create policy bid_prospects_insert on public.bid_prospects for insert to authenticated with check (private.can_write_domain());
create policy bid_prospects_update on public.bid_prospects for update to authenticated using (private.can_write_domain()) with check (private.can_write_domain());
create policy bid_prospects_delete on public.bid_prospects for delete to authenticated using (private.can_write_domain());

-- 2) A listing is for a property, or for a prospect that has no property yet
alter table public.bid_listings alter column property_id drop not null;
alter table public.bid_listings add column if not exists prospect_id uuid references public.bid_prospects(id);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bid_listings_has_target') then
    alter table public.bid_listings add constraint bid_listings_has_target check (property_id is not null or prospect_id is not null);
  end if;
end $$;
create unique index if not exists bid_listings_one_open_per_prospect on public.bid_listings (prospect_id) where status = 'open' and prospect_id is not null;
create index if not exists bid_listings_prospect_idx on public.bid_listings (prospect_id);

-- 3) Board view: same columns in the same order, plus prospect_id and is_prospect at the end
create or replace view public.bid_board as
 select bl.id as listing_id,
    bl.property_id,
    bl.status,
    bl.target_payout_min,
    bl.target_payout_max,
    bl.notes_for_cleaners,
    p.property_id as property_code,
    coalesce(p.name, pr.name) as property_name,
    coalesce(p.property_type, pr.property_type) as property_type,
    coalesce(p.address, pr.address) as address,
    coalesce(p.city, pr.city) as city,
    coalesce(p.state, pr.state) as state,
    coalesce(p.zip_code, pr.zip_code) as zip_code,
    coalesce(p.square_footage, pr.square_footage) as square_footage,
    coalesce(p.listing_link, pr.listing_link) as listing_link,
    coalesce(z.market_name, pr.market) as market_name,
    z.region,
    z.color_zone,
    b.sleep_count,
    coalesce(b.total_beds_made, pr.bedrooms) as total_beds_made,
    coalesce(a.full_bathrooms, floor(pr.bathrooms)::numeric(3,1)) as full_bathrooms,
    coalesce(a.half_bathrooms, case when pr.bathrooms is not null and pr.bathrooms - floor(pr.bathrooms) >= 0.5 then 1 else 0 end) as half_bathrooms,
    bl.prospect_id,
    (bl.property_id is null) as is_prospect
   from bid_listings bl
     left join properties p on p.id = bl.property_id
     left join bid_prospects pr on pr.id = bl.prospect_id
     left join zones z on z.id = p.zone_id
     left join beds b on b.property_id = p.id
     left join amenities a on a.property_id = p.id
  where bl.status = 'open'::text and (p.id is null or p.deleted_at is null);

-- 4) Approve a bid on a prospect listing: fills the listing and records the payout on the prospect. Pricing is not touched.
create or replace function public.approve_prospect_listing(p_listing_id uuid, p_payout_amount numeric, p_awarded_user_id text, p_awarded_bid_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_prospect uuid;
begin
  select prospect_id into v_prospect
    from public.bid_listings
    where id = p_listing_id and status = 'open' and property_id is null and prospect_id is not null
    for update;

  if v_prospect is null then
    raise exception 'Listing % is not an open prospect listing', p_listing_id;
  end if;

  update public.bid_listings
    set status = 'filled',
        awarded_bid_id = p_awarded_bid_id,
        awarded_user_id = p_awarded_user_id,
        awarded_amount = p_payout_amount,
        filled_at = now(),
        updated_at = now()
    where id = p_listing_id;

  update public.bid_prospects
    set status = 'awarded',
        awarded_payout = p_payout_amount,
        awarded_user_id = p_awarded_user_id,
        updated_at = now()
    where id = v_prospect;
end;
$function$;

-- 5) Link a prospect to its property once onboarded: listings move to the property and the awarded payout goes into pricing
create or replace function public.link_prospect_to_property(p_prospect_id uuid, p_property_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_prospect public.bid_prospects%rowtype;
  v_rows integer := 0;
begin
  select * into v_prospect from public.bid_prospects where id = p_prospect_id for update;
  if not found then
    raise exception 'Prospect % does not exist', p_prospect_id;
  end if;
  if v_prospect.matched_property_id is not null then
    raise exception 'This prospect is already linked to a property';
  end if;
  if not exists (select 1 from public.properties where id = p_property_id and deleted_at is null) then
    raise exception 'Property % does not exist', p_property_id;
  end if;
  if exists (select 1 from public.bid_prospects where matched_property_id = p_property_id) then
    raise exception 'That property is already linked to another prospect';
  end if;
  if exists (select 1 from public.bid_listings where prospect_id = p_prospect_id and status = 'open')
     and exists (select 1 from public.bid_listings where property_id = p_property_id and status = 'open') then
    raise exception 'That property already has an open bid listing. Cancel one of the two listings first.';
  end if;

  update public.bid_listings
    set property_id = p_property_id, updated_at = now()
    where prospect_id = p_prospect_id and property_id is null;

  if v_prospect.awarded_payout is not null then
    update public.pricing
      set contractor_payout = v_prospect.awarded_payout, updated_at = now()
      where property_id = p_property_id;
    get diagnostics v_rows = row_count;
  end if;

  update public.bid_prospects
    set matched_property_id = p_property_id, status = 'onboarded', updated_at = now()
    where id = p_prospect_id;

  return jsonb_build_object('pricing_updated', v_rows > 0, 'payout', v_prospect.awarded_payout);
end;
$function$;

revoke execute on function public.approve_prospect_listing(uuid, numeric, text, uuid) from public, anon, authenticated;
revoke execute on function public.link_prospect_to_property(uuid, uuid) from public, anon, authenticated;
grant execute on function public.approve_prospect_listing(uuid, numeric, text, uuid) to service_role;
grant execute on function public.link_prospect_to_property(uuid, uuid) to service_role;

-- 6) Keep the Firebase prospect list: the 25 prospect rows from the Dec 2 import become potential properties (re-runnable)
insert into public.bid_prospects (name, address, market, bedrooms, bathrooms, square_footage, listing_link, internal_notes, source_archive_id)
select coalesce(nullif(btrim(a.property_name), ''), 'Unnamed prospect'),
       nullif(btrim(a.address), ''),
       nullif(btrim(a.market), ''),
       case when a.bedrooms is null then null else round(a.bedrooms)::integer end,
       a.bathrooms,
       case when a.square_footage is null or a.square_footage <= 0 then null else round(a.square_footage)::integer end,
       nullif(btrim(a.listing_link), ''),
       concat_ws(' ', 'Imported from the Firebase prospect list (Dec 2).',
                 case when nullif(btrim(a.payout_bid_range), '') is not null then 'Firebase payout range: ' || btrim(a.payout_bid_range) || '.' end,
                 nullif(btrim(a.notes), '')),
       a.id
from public.bid_prospect_archive a
where a.kind = 'prospect'
on conflict (source_archive_id) do nothing;

-- 7) Tidy default grants (applied after the migration): the API never needs these, and TRUNCATE ignores RLS
revoke truncate, references, trigger on public.bid_prospects from authenticated, anon;
