begin;

-- Namespaced records in the existing worker state table do not affect collector cursors.
create or replace function public.stratops_conflict_source_admin(
    p_session text, p_id text, p_operation text, p_requires_probe boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    actor uuid;
    state_key_name text;
begin
    select m.id into actor
    from public.stratops_member_sessions s join public.stratops_members m on m.id=s.member_id
    join public.stratops_audience_administrators a on a.member_id=m.id
    where s.digest=p_session and s.expires_at>now() and m.verified_at is not null and m.suspended_at is null
    for share of s,m,a;
    if actor is null then return null; end if;
    if p_id is null or p_id !~ '^[a-z0-9][a-z0-9._-]{0,99}$' or
        p_operation is null or p_operation not in ('enable','disable','probe') or
        p_requires_probe is null then return '{"error":"invalid_source"}'; end if;
    if p_operation='enable' and p_requires_probe and not exists (
        select 1 from public.worker_state
        where state_key='conflict-probe:'||p_id and last_message_id=1 and updated_at>now()-interval '24 hours'
    ) then return '{"error":"source_probe_required"}'; end if;
    state_key_name := (case when p_operation='probe' then 'conflict-probe:' else 'conflict-source:' end)||p_id;
    insert into public.worker_state(state_key,last_message_id,updated_at)
    values(state_key_name,case when p_operation='disable' then 0 else 1 end,now())
    on conflict (state_key) do update set last_message_id=excluded.last_message_id,updated_at=excluded.updated_at;
    insert into public.stratops_audience_audit(actor_id,action) values(actor,'source_'||p_operation||':'||p_id);
    return '{"ok":true}';
end;
$$;

revoke all on function public.stratops_conflict_source_admin(text,text,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.stratops_conflict_source_admin(text,text,text,boolean) to service_role;
commit;
