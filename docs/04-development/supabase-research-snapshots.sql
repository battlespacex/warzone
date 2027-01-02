begin;

create table if not exists public.stratops_research_snapshots (
  source text primary key check (source in ('wdi', 'unhcr', 'nsidc')),
  attempted_at timestamptz not null,
  collected_at timestamptz,
  outcome text not null check (outcome in ('available', 'empty', 'failed')),
  reason text,
  observations jsonb not null default '[]'::jsonb
    check (jsonb_typeof(observations) = 'array' and jsonb_array_length(observations) <= 4000),
  stats jsonb not null default '{}'::jsonb check (jsonb_typeof(stats) = 'object')
);

alter table public.stratops_research_snapshots enable row level security;
revoke all on public.stratops_research_snapshots from public, anon, authenticated;
grant select, insert, update on public.stratops_research_snapshots to service_role;

create or replace function public.stratops_claim_research_collection(p_source text, p_attempted_at timestamptz)
returns boolean
language sql
set search_path = ''
as $$
  with claimed as (
    insert into public.stratops_research_snapshots as snapshot (source, attempted_at, outcome, reason)
      values (p_source, p_attempted_at, 'failed', 'collection_interrupted')
    on conflict (source) do update
      set attempted_at = excluded.attempted_at
      where snapshot.attempted_at <= excluded.attempted_at - interval '1 day'
        and (snapshot.outcome <> 'available' or
             snapshot.collected_at <= excluded.attempted_at - interval '30 days')
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke all on function public.stratops_claim_research_collection(text, timestamptz) from public, anon, authenticated;
grant execute on function public.stratops_claim_research_collection(text, timestamptz) to service_role;

commit;
