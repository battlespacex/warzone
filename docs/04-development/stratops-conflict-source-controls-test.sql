-- Disposable database only. Requires worker_state and the existing audience prerequisites.
begin;
do $$
declare
    administrator uuid;
    member uuid;
    admin_session text := repeat('a',64);
    member_session text := repeat('b',64);
    source text := 'regional-policy-fixture';
    receipt jsonb;
begin
    insert into public.stratops_members(email,display_name,password_hash,verified_at,registration_consent_at)
        values('source-admin@example.test','Source admin','fixture',now(),now()) returning id into administrator;
    insert into public.stratops_members(email,display_name,password_hash,verified_at,registration_consent_at)
        values('source-member@example.test','Source member','fixture',now(),now()) returning id into member;
    insert into public.stratops_audience_administrators(member_id) values(administrator);
    insert into public.stratops_member_sessions(member_id,digest,expires_at)
        values(administrator,admin_session,now()+interval '1 day'),(member,member_session,now()+interval '1 day');
    if has_function_privilege('authenticated','public.stratops_conflict_source_admin(text,text,text,boolean)','execute')
        or public.stratops_conflict_source_admin(member_session,source,'enable',true) is not null
        or public.stratops_conflict_source_admin(member_session,source,'probe',true) is not null
        then raise exception 'A standard user can affect source state'; end if;
    if public.stratops_conflict_source_admin(admin_session,source,'enable',true)->>'error' is distinct from 'source_probe_required'
        then raise exception 'Unvalidated feed can be enabled'; end if;
    perform public.stratops_conflict_source_admin(admin_session,source,'probe',true);
    receipt := public.stratops_conflict_source_admin(admin_session,source,'enable',true);
    if receipt->>'ok' is distinct from 'true'
        or not exists(select 1 from public.worker_state where state_key='conflict-source:'||source and last_message_id=1)
        then raise exception 'Enable was not persisted'; end if;
    perform public.stratops_conflict_source_admin(admin_session,source,'disable',true);
    if not exists(select 1 from public.worker_state where state_key='conflict-source:'||source and last_message_id=0)
        or not exists(select 1 from public.stratops_audience_audit where actor_id=administrator and action='source_disable:'||source)
        then raise exception 'Disable was not persisted and audited'; end if;
    update public.worker_state set updated_at=now()-interval '25 hours' where state_key='conflict-probe:'||source;
    if public.stratops_conflict_source_admin(admin_session,source,'enable',true)->>'error' is distinct from 'source_probe_required'
        then raise exception 'Stale probes can enable new feeds'; end if;
end;
$$;
rollback;
