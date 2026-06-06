create extension if not exists pgcrypto with schema extensions;

create table public.hotspots (
  id uuid primary key default gen_random_uuid(),
  stable_place_key text not null unique,
  osm_type text not null,
  osm_id bigint not null,
  name text not null,
  category text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  confidence text not null check (confidence in ('low', 'medium', 'high')),
  score integer not null check (score between 0 and 100),
  reasoning text not null,
  sources jsonb not null default '[]'::jsonb,
  evidence_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.hotspot_claims (
  user_id uuid primary key references auth.users(id) on delete cascade,
  hotspot_id uuid not null references public.hotspots(id) on delete cascade,
  claimed_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '72 hours'),
  check (expires_at > claimed_at)
);

create table public.search_cache (
  cache_key text primary key,
  center_latitude double precision not null,
  center_longitude double precision not null,
  center_label text not null,
  response jsonb not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index hotspots_location_idx on public.hotspots (latitude, longitude);
create index hotspot_claims_hotspot_active_idx on public.hotspot_claims (hotspot_id, expires_at);
create index search_cache_expires_idx on public.search_cache (expires_at);

alter table public.hotspots enable row level security;
alter table public.hotspot_claims enable row level security;
alter table public.search_cache enable row level security;

create policy "Authenticated users can read hotspots"
  on public.hotspots for select
  to authenticated
  using (true);

create policy "Users can read their own claims"
  on public.hotspot_claims for select
  to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.hotspots from anon, authenticated;
revoke all on public.hotspot_claims from anon, authenticated;
revoke all on public.search_cache from anon, authenticated;

grant select on public.hotspots to authenticated;
grant select (user_id, hotspot_id, claimed_at, expires_at) on public.hotspot_claims to authenticated;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger hotspots_set_updated_at
before update on public.hotspots
for each row execute function public.set_updated_at();

create or replace function public.get_hotspot_claim_counts(p_hotspot_ids uuid[])
returns table(hotspot_id uuid, claim_count integer)
language sql
security definer
set search_path = public
as $$
  select c.hotspot_id, count(*)::integer as claim_count
  from public.hotspot_claims c
  where c.expires_at > now()
    and c.hotspot_id = any(p_hotspot_ids)
  group by c.hotspot_id;
$$;

create or replace function public.claim_hotspot(p_hotspot_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.hotspot_claims%rowtype;
  v_expires_at timestamptz := now() + interval '72 hours';
  v_claim_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'Authentication is required to claim a hotspot.';
  end if;

  delete from public.hotspot_claims where expires_at <= now();

  if not exists (select 1 from public.hotspots where id = p_hotspot_id) then
    raise exception 'Hotspot not found.';
  end if;

  select * into v_existing
  from public.hotspot_claims
  where user_id = v_user_id
  limit 1;

  if found then
    select count(*)::integer into v_claim_count
    from public.hotspot_claims
    where hotspot_id = v_existing.hotspot_id
      and expires_at > now();

    return jsonb_build_object(
      'ok', false,
      'hotspot_id', v_existing.hotspot_id,
      'expires_at', v_existing.expires_at,
      'claim_count', v_claim_count,
      'message', 'You already have an active hotspot claim.'
    );
  end if;

  insert into public.hotspot_claims (user_id, hotspot_id, expires_at)
  values (v_user_id, p_hotspot_id, v_expires_at);

  select count(*)::integer into v_claim_count
  from public.hotspot_claims
  where hotspot_id = p_hotspot_id
    and expires_at > now();

  return jsonb_build_object(
    'ok', true,
    'hotspot_id', p_hotspot_id,
    'expires_at', v_expires_at,
    'claim_count', v_claim_count,
    'message', 'Hotspot claimed for the next 3 days.'
  );
end;
$$;

grant execute on function public.get_hotspot_claim_counts(uuid[]) to authenticated;
grant execute on function public.claim_hotspot(uuid) to authenticated;
