-- Apply after supabase-provider-quota.sql and the audience admin schema.
begin;
create or replace function public.stratops_x_news_configure(
    p_session text, p_revision integer, p_action text, p_config jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    actor uuid;
    current_state jsonb;
    ledger_key constant text := '9ab39d9be4818248aca9434a05ecd3f504f82ca98dad2e87a32be0d3b8002292';
begin
    select m.id into actor
    from public.stratops_member_sessions s join public.stratops_members m on m.id = s.member_id
    join public.stratops_audience_administrators a on a.member_id = m.id
    where s.digest = p_session and s.expires_at > now() and m.verified_at is not null and m.suspended_at is null
    for share of s,m,a;
    if actor is null then return null; end if;
    if p_action is null or p_action not in ('settings', 'save', 'delete') or
        jsonb_typeof(p_config->'sources') is distinct from 'array' or
        jsonb_typeof(p_config->'enabled') is distinct from 'boolean' or
        octet_length(p_config::text) > 2000000 then
        return '{"error":"x_invalid_configuration"}';
    end if;
    if (select count(*) from jsonb_array_elements(p_config->'sources') s where s->'enabled' = 'true') > 6 then
        return '{"error":"x_active_limit"}';
    end if;
    insert into public.stratops_provider_quota(key) values(ledger_key) on conflict do nothing;
    select state into strict current_state from public.stratops_provider_quota where key = ledger_key for update;
    if p_revision is distinct from coalesce((current_state #>> '{config,revision}')::integer, 0) then
        return '{"error":"x_revision_changed"}';
    end if;
    if p_action = 'delete' and current_state ? 'runtime' then
        current_state := jsonb_set(current_state, '{runtime}',
            coalesce((select jsonb_object_agg(r.key, r.value) from jsonb_each(current_state->'runtime') r
                where exists (select 1 from jsonb_array_elements(p_config->'sources') s where s->>'id' = r.key)), '{}'::jsonb));
    end if;
    update public.stratops_provider_quota
    set state = jsonb_set(current_state, '{config}', p_config || jsonb_build_object('revision', p_revision + 1)),
        version = version + 1, updated_at = now()
    where key = ledger_key;
    insert into public.stratops_audience_audit(actor_id, action)
    values (actor, 'x_news_' || p_action || ':' || (p_revision + 1));
    return jsonb_build_object('ok', true, 'revision', p_revision + 1);
end $$;
revoke all on function public.stratops_x_news_configure(text,integer,text,jsonb) from public, anon, authenticated;
grant execute on function public.stratops_x_news_configure(text,integer,text,jsonb) to service_role;
commit;
