begin;

create table if not exists public.stratops_conflict_health (
    singleton boolean primary key default true check (singleton),
    completed_at timestamptz not null,
    stale_at timestamptz not null,
    state text not null check (state in ('success', 'partial', 'failed', 'skipped')),
    last_success_at timestamptz,
    diagnostics jsonb not null
);

alter table public.stratops_conflict_health enable row level security;
revoke all on table public.stratops_conflict_health from public, anon, authenticated;
grant select, insert, update on table public.stratops_conflict_health to service_role;

create or replace function public.record_stratops_conflict_health(
    p_completed_at timestamptz, p_stale_at timestamptz, p_state text, p_diagnostics jsonb
) returns void language sql set search_path = pg_catalog, public as $$
    insert into public.stratops_conflict_health as health
        (singleton, completed_at, stale_at, state, last_success_at, diagnostics)
    values (true, p_completed_at, p_stale_at, p_state,
        case when p_state = 'success' then p_completed_at end, p_diagnostics)
    on conflict (singleton) do update set
        completed_at = excluded.completed_at,
        stale_at = excluded.stale_at,
        state = excluded.state,
        last_success_at = coalesce(excluded.last_success_at, health.last_success_at),
        diagnostics = excluded.diagnostics
    where excluded.completed_at > health.completed_at;
$$;

revoke all on function public.record_stratops_conflict_health(timestamptz, timestamptz, text, jsonb)
    from public, anon, authenticated;
grant execute on function public.record_stratops_conflict_health(timestamptz, timestamptz, text, jsonb)
    to service_role;

commit;
