-- Run only in a disposable database with the Audience Administration and source registry migrations.
begin;
do $$
declare
    administrator uuid;
    ordinary_member uuid;
    admin_session text := repeat('a',64);
    member_session text := repeat('b',64);
    example jsonb := '[{"job":"conflict","id":"source-fixture","enabled":false}]';
    result jsonb;
begin
    if (public.stratops_source_registry_snapshot()->>'revision')::int <> 0 then
        raise exception 'The fixture requires an empty disposable registry';
    end if;
    insert into public.stratops_members(email,display_name,password_hash,verified_at,registration_consent_at)
    values ('registry-fixture@example.test','Registry fixture','fixture-hash',now(),now()) returning id into administrator;
    insert into public.stratops_members(email,display_name,password_hash,verified_at,registration_consent_at)
    values ('registry-member@example.test','Ordinary fixture','fixture-hash',now(),now()) returning id into ordinary_member;
    insert into public.stratops_member_sessions(member_id,digest,expires_at) values
        (administrator,admin_session,now()+interval '1 hour'),(ordinary_member,member_session,now()+interval '1 hour');
    insert into public.stratops_audience_administrators(member_id) values(administrator);

    if has_function_privilege('anon','public.stratops_source_registry_snapshot()','execute') or
       has_function_privilege('authenticated','public.stratops_manage_source_registry(text,text,integer,jsonb)','execute') or
       public.stratops_manage_source_registry(member_session,'import',0,example) is not null then
        raise exception 'Administrator authorization failed';
    end if;
    result := public.stratops_manage_source_registry(admin_session,'import',0,example);
    if result->>'ok' is distinct from 'true' or result->>'added' is distinct from '1' then
        raise exception 'Expected one committed addition: %', result;
    end if;
    if public.stratops_manage_source_registry(admin_session,'import',0,example)->>'error' is distinct from 'source_revision_changed' then
        raise exception 'A stale import could have overwritten the committed revision';
    end if;
    result := public.stratops_manage_source_registry(admin_session,'edit',1,
        '[{"job":"general","id":"preexisting","knownSource":true,"notes":"metadata only"}]');
    if result->>'modified' is distinct from '1' or jsonb_array_length(public.stratops_source_registry_snapshot()->'rows') <> 2 then
        raise exception 'Editing a static source should preserve missing rows and count as modification';
    end if;
    result := public.stratops_manage_source_registry(admin_session,'restore',2,'{"revision":2}');
    if result->>'ok' is distinct from 'true' or public.stratops_source_registry_snapshot()->'rows' <> example then
        raise exception 'Restore did not recover the previous source configuration';
    end if;
    if jsonb_array_length(public.stratops_manage_source_registry(admin_session,'history',null,null)) <> 3 or
       (select count(*) from public.stratops_audience_audit where actor_id = administrator and action like 'source_registry_%') <> 3 then
        raise exception 'Source revisions were not recorded in history and audit';
    end if;
end;
$$;
rollback;
