begin;

create table if not exists public.stratops_source_configuration (
    singleton boolean primary key default true check (singleton),
    revision integer not null default 0,
    updated_at timestamptz not null default now(),
    rows jsonb not null default '[]'::jsonb check (jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) <= 2500)
);
insert into public.stratops_source_configuration (singleton) values (true) on conflict do nothing;

create table if not exists public.stratops_source_configuration_history (
    revision integer primary key,
    previous_revision integer not null,
    created_at timestamptz not null default now(),
    actor_id uuid references public.stratops_members on delete set null,
    operation text not null,
    added integer not null,
    modified integer not null,
    previous_rows jsonb not null
);
alter table public.stratops_source_configuration enable row level security;
alter table public.stratops_source_configuration_history enable row level security;
revoke all on public.stratops_source_configuration, public.stratops_source_configuration_history from public, anon, authenticated, service_role;

create or replace function public.stratops_source_registry_snapshot()
returns jsonb language sql stable security definer set search_path = '' as $$
    select jsonb_build_object('revision', revision, 'updatedAt', updated_at, 'rows', rows)
    from public.stratops_source_configuration where singleton
$$;

create or replace function public.stratops_manage_source_registry(
    p_session text, p_operation text, p_revision integer, p_changes jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    actor uuid;
    current_config public.stratops_source_configuration%rowtype;
    next_rows jsonb;
    target integer;
    added integer := 0;
    modified integer := 0;
begin
    select m.id into actor
    from public.stratops_member_sessions s join public.stratops_members m on m.id = s.member_id
    join public.stratops_audience_administrators a on a.member_id = m.id
    where s.digest = p_session and s.expires_at > now() and m.verified_at is not null and m.suspended_at is null
    for share of s,m,a;
    if actor is null then return null; end if;
    if p_operation = 'history' then
        return coalesce((select jsonb_agg(to_jsonb(entry) order by entry.revision desc) from (
            select h.revision, h.previous_revision, h.created_at, h.actor_id, h.operation, h.added, h.modified, 'applied' as result
            from public.stratops_source_configuration_history h order by h.revision desc limit 50
        ) entry), '[]'::jsonb);
    end if;
    select * into current_config from public.stratops_source_configuration where singleton for update;
    if p_revision is distinct from current_config.revision then return '{"error":"source_revision_changed"}'; end if;
    if p_operation = 'restore' then
        target := (p_changes->>'revision')::integer;
        select previous_rows into next_rows from public.stratops_source_configuration_history where revision = target;
        if not found then return '{"error":"source_revision_missing"}'; end if;
        if next_rows = current_config.rows then return '{"error":"source_no_changes"}'; end if;
    elsif p_operation in ('import','edit','enable','disable','permission','test') then
        if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) not between 1 and 2500 then
            return '{"error":"source_invalid_changes"}';
        end if;
        if exists (select 1 from jsonb_array_elements(p_changes) e
            where jsonb_typeof(e) <> 'object' or nullif(e->>'id','') is null or nullif(e->>'job','') is null)
            or (select count(distinct (e->>'job',e->>'id')) from jsonb_array_elements(p_changes) e) <> jsonb_array_length(p_changes) then
            return '{"error":"source_invalid_changes"}';
        end if;
        select count(*) filter (where old.e is null and new.e->>'knownSource' is distinct from 'true'),
            count(*) filter (where (old.e is null and new.e->>'knownSource' = 'true') or (old.e is not null and old.e <> new.e))
        into added, modified from jsonb_array_elements(p_changes) new(e)
        left join jsonb_array_elements(current_config.rows) old(e) on (new.e->>'job',new.e->>'id') = (old.e->>'job',old.e->>'id');
        if added + modified = 0 then return '{"error":"source_no_changes"}'; end if;
        select jsonb_agg(e order by e->>'job', e->>'id') into next_rows from (
            select e from jsonb_array_elements(current_config.rows) old(e)
            where not exists (select 1 from jsonb_array_elements(p_changes) proposed(p)
                where (old.e->>'job',old.e->>'id') = (p->>'job',p->>'id'))
            union all select e from jsonb_array_elements(p_changes) incoming(e)
        ) all_rows;
    else return '{"error":"source_invalid_changes"}';
    end if;
    if jsonb_array_length(next_rows) > 2500 or octet_length(next_rows::text) > 2000000 then
        return '{"error":"source_inventory_limit"}';
    end if;
    insert into public.stratops_source_configuration_history
        (revision, previous_revision, actor_id, operation, added, modified, previous_rows)
    values (current_config.revision + 1, current_config.revision, actor, p_operation, added, modified, current_config.rows);
    update public.stratops_source_configuration
    set revision = current_config.revision + 1, updated_at = now(), rows = next_rows where singleton;
    insert into public.stratops_audience_audit (actor_id, action) values (actor,
        'source_registry_' || p_operation || ':' || (current_config.revision + 1) ||
        case when target is null then '' else ':restore_' || target end);
    return jsonb_build_object('ok', true, 'revision', current_config.revision + 1, 'added', added, 'modified', modified);
end
$$;
revoke all on function public.stratops_source_registry_snapshot() from public, anon, authenticated, service_role;
revoke all on function public.stratops_manage_source_registry(text,text,integer,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.stratops_source_registry_snapshot() to service_role;
grant execute on function public.stratops_manage_source_registry(text,text,integer,jsonb) to service_role;
commit;
