-- Run only in a disposable database after phases 1–3 and both directory migrations.
begin;
do $$
declare
    primary_id uuid;
    secondary_id uuid;
    ordinary_id uuid;
    protected_subscriber uuid;
    opted_out uuid;
    pending_id uuid;
    recent_id uuid;
    original_consent_at timestamptz;
    budget_before jsonb;
    quota_case text;
    response jsonb;
    primary_session text := repeat('a',64);
    secondary_session text := repeat('b',64);
    ordinary_session text := repeat('c',64);
    replacement_session text := repeat('d',64);
begin
    insert into public.stratops_members(email,display_name,password_hash,verified_at,registration_consent_at)
        values ('directory-primary@example.test','Primary','fixture',now(),now()) returning id into primary_id;
    insert into public.stratops_members(email,display_name,password_hash,verified_at,registration_consent_at)
        values ('directory-secondary@example.test','Secondary','fixture',now(),now()) returning id into secondary_id;
    insert into public.stratops_members(email,display_name,password_hash,verified_at,registration_consent_at)
        values ('directory-ordinary@example.test','Ordinary','fixture',now(),now()) returning id into ordinary_id;
    insert into public.stratops_audience_administrators(member_id) values(primary_id),(secondary_id);
    update public.stratops_audience_directory_settings set primary_admin_id=primary_id,notifications_since=now()-interval '1 minute' where singleton;
    insert into public.stratops_member_sessions(member_id,digest,expires_at)
        values(primary_id,primary_session,now()+interval '1 day'),(secondary_id,secondary_session,now()+interval '1 day'),
            (ordinary_id,ordinary_session,now()+interval '1 day');

    if has_function_privilege('authenticated','public.stratops_audience_directory(text,text,jsonb)','execute')
        or public.stratops_audience_directory(ordinary_session,'promote',jsonb_build_object('id',ordinary_id,'kind','members','confirm',true)) is not null then
        raise exception 'Unauthorized directory access or self promotion';
    end if;
    response := public.stratops_audience_directory(secondary_session,'demote',jsonb_build_object('id',primary_id,'kind','members','confirm',true));
    if response#>>'{results,0,result}' is distinct from 'protected_or_missing' then raise exception 'Primary role was not protected'; end if;
    response := public.stratops_audience_directory(secondary_session,'disable',jsonb_build_object('id',primary_id,'kind','members','confirm',true));
    if response#>>'{results,0,result}' is distinct from 'protected_or_missing' then raise exception 'Primary account was not protected'; end if;
    response := public.stratops_audience_directory(primary_session,'demote',jsonb_build_object('id',primary_id,'kind','members','confirm',true));
    if response#>>'{results,0,result}' is distinct from 'protected_or_missing' then raise exception 'Self demotion was allowed'; end if;
    response := public.stratops_audience_directory(primary_session,'demote',jsonb_build_object('id',secondary_id,'kind','members','confirm',true));
    if response#>>'{results,0,result}' is distinct from 'ok' or
        public.stratops_audience_admin(secondary_session,'authorize') is not null or
        public.stratops_member_session(secondary_session,false) is not null then raise exception 'Demotion did not revoke access'; end if;
    response := public.stratops_audience_directory(primary_session,'promote',jsonb_build_object('id',ordinary_id,'kind','members','confirm',true));
    if response#>>'{results,0,result}' is distinct from 'ok' or
        public.stratops_member_session(ordinary_session,false) is not null then raise exception 'Promotion must require a new session'; end if;
    insert into public.stratops_member_sessions(member_id,digest,expires_at) values(ordinary_id,ordinary_session,now()+interval '1 day');
    if public.stratops_audience_admin(ordinary_session,'authorize')->>'authorized' is distinct from 'true' then raise exception 'Promoted member denied'; end if;

    response := public.stratops_audience_directory(primary_session,'members','{"role":"admin","unread":true}');
    if jsonb_array_length(response->'rows')<>2 then raise exception 'Role or unread filter failed'; end if;
    perform public.stratops_audience_directory(primary_session,'review_notifications',jsonb_build_object('kind','members','ids',jsonb_build_array(ordinary_id)));
    perform public.stratops_audience_directory(primary_session,'review_notifications',jsonb_build_object('kind','members','ids',jsonb_build_array(ordinary_id)));
    delete from public.stratops_member_sessions where member_id=primary_id;
    insert into public.stratops_member_sessions(member_id,digest,expires_at) values(primary_id,replacement_session,now()+interval '1 day');
    response := public.stratops_audience_directory(replacement_session,'members','{"role":"admin","unread":true}');
    if jsonb_array_length(response->'rows')<>1 or public.stratops_audience_directory(ordinary_session,'members')->'notifications'->>'members'<>'3' then
        raise exception 'Notification receipts did not persist independently';
    end if;

    insert into public.stratops_newsletter_subscribers(email,status,signup_source,consent_version,consent_at,unsubscribed_at)
        values ('directory-ordinary@example.test','unsubscribed','app','stratops-newsletter-v1',now()-interval '2 days',now()-interval '1 day') returning id into opted_out;
    insert into public.stratops_newsletter_subscribers(email,status,signup_source,consent_version,consent_at)
        values ('suppressed@example.test','suppressed','app','stratops-newsletter-v1',now()) returning id into protected_subscriber;
    insert into public.stratops_newsletter_subscribers(email,status,signup_source,consent_version,consent_at,updated_at)
        values ('directory-secondary@example.test','pending','app','stratops-newsletter-v1',now()-interval '26 hours',now()-interval '26 hours') returning id into pending_id;
    recent_id := public.stratops_newsletter_claim('directory-recent@example.test','app',repeat('8',64));
    if recent_id is null then raise exception 'Could not create public signup fixture'; end if;
    update public.stratops_newsletter_subscribers set updated_at=now()-interval '14 minutes', consent_at=now()-interval '14 minutes'
        where id=recent_id returning consent_at into original_consent_at;
    select to_jsonb(b) into budget_before from public.stratops_newsletter_budget b where singleton;
    response := public.stratops_audience_directory(replacement_session,'send_confirmation',jsonb_build_object(
        'kind','subscribers','id',recent_id,'confirm',true,'digest',repeat('9',64)));
    if response#>>'{results,0,result}' is distinct from 'confirmation_cooldown'
        or (response#>>'{results,0,confirmation_available_at}')::timestamptz is distinct from now()+interval '1 minute'
        or response->'confirmations' is distinct from '[]'::jsonb
        or (select to_jsonb(b) from public.stratops_newsletter_budget b where singleton) is distinct from budget_before
        then raise exception 'The resend cooldown must return availability without consuming quota: %',response; end if;
    response := public.stratops_audience_directory(replacement_session,'subscribers','{"search":"directory-recent"}');
    if (response#>>'{rows,0,confirmation_available_at}')::timestamptz is distinct from now()+interval '1 minute'
        or (response->>'confirmation_clock')::timestamptz is distinct from now()
        then raise exception 'Directory cooldown metadata missing: %',response; end if;

    update public.stratops_newsletter_subscribers set updated_at=now()-interval '15 minutes' where id=recent_id;
    if public.stratops_newsletter_claim('directory-recent@example.test','app',repeat('7',64)) is not null
        then raise exception 'The public signup cooldown should still be 24 hours'; end if;
    response := public.stratops_audience_directory(replacement_session,'send_confirmation',jsonb_build_object(
        'kind','subscribers','id',recent_id,'confirm',true,'digest',repeat('9',64)));
    if response#>>'{results,0,result}' is distinct from 'confirmation_reserved'
        or not exists(select 1 from public.stratops_newsletter_subscribers where id=recent_id and consent_at=original_consent_at
            and confirmation_digest=repeat('9',64) and confirmation_expires_at=now()+interval '48 hours')
        then raise exception 'Resend must become available at 15 minutes and preserve consent and expiry: %',response; end if;

    update public.stratops_newsletter_subscribers set updated_at=now()-interval '15 minutes' where id=recent_id;
    select to_jsonb(b) into budget_before from public.stratops_newsletter_budget b where singleton;
    foreach quota_case in array array['day','month'] loop
        update public.stratops_newsletter_budget set daily_attempts=case when quota_case='day' then 10 else 1 end,
            monthly_attempts=case when quota_case='month' then 100 else 10 end where singleton;
        response := public.stratops_audience_directory(replacement_session,'send_confirmation',jsonb_build_object(
            'kind','subscribers','id',recent_id,'confirm',true,'digest',repeat('7',64)));
        if response#>>'{results,0,result}' is distinct from 'quota' or response->'confirmations' is distinct from '[]'::jsonb
            then raise exception 'Resend did not honor the % quota: %',quota_case,response; end if;
    end loop;
    update public.stratops_newsletter_budget set daily_attempts=(budget_before->>'daily_attempts')::integer,
        monthly_attempts=(budget_before->>'monthly_attempts')::integer where singleton;

    update public.stratops_newsletter_subscribers set consent_version='fixture-outdated' where id=recent_id;
    response := public.stratops_audience_directory(replacement_session,'send_confirmation',jsonb_build_object(
        'kind','subscribers','id',recent_id,'confirm',true,'digest',repeat('7',64)));
    if response#>>'{results,0,result}' is distinct from 'consent_required' or response->'confirmations' is distinct from '[]'::jsonb
        then raise exception 'Resend accepted outdated consent: %',response; end if;

    response := public.stratops_audience_directory(replacement_session,'bulk',jsonb_build_object(
        'kind','subscribers','operation','subscribe','ids',jsonb_build_array(opted_out,protected_subscriber,pending_id),
        'confirm',true,'digests',jsonb_build_object(pending_id::text,repeat('e',64))));
    if jsonb_array_length(response->'confirmations')<>1
        or not (response->'results' @> '[{"result":"suppressed"},{"result":"consent_required"},{"result":"confirmation_reserved"}]')
        or not exists(select 1 from public.stratops_newsletter_subscribers where id=opted_out and status='unsubscribed' and unsubscribed_at is not null)
        then raise exception 'Consent or suppression boundary failed: %',response; end if;
    if public.stratops_audience_directory(replacement_session,'confirmation_recipient',jsonb_build_object(
        'id',response#>>'{confirmations,0,auditId}','subscriber',pending_id,'digest',repeat('e',64)
    ))->>'email' is distinct from 'directory-secondary@example.test' then raise exception 'Live confirmation receipt could not be verified'; end if;
    if not public.stratops_newsletter_apply('confirm',repeat('e',64)) then raise exception 'Confirmation did not use existing newsletter flow'; end if;
    response := public.stratops_audience_directory(replacement_session,'unsubscribe',jsonb_build_object(
        'kind','members','id',secondary_id,'confirm',true));
    if response#>>'{results,0,result}' is distinct from 'ok'
        or not exists(select 1 from public.stratops_newsletter_subscribers where id=pending_id and status='unsubscribed')
        then raise exception 'Member and subscriber status diverged'; end if;
    insert into public.stratops_member_sessions(member_id,digest,expires_at) values(secondary_id,secondary_session,now()+interval '1 day');
    response := public.stratops_audience_directory(replacement_session,'revoke_session',jsonb_build_object(
        'kind','members','id',secondary_id,'confirm',true));
    if response#>>'{results,0,result}' is distinct from 'ok' or public.stratops_member_session(secondary_session,false) is not null
        then raise exception 'Explicit revocation did not revoke session'; end if;
    response := public.stratops_audience_directory(replacement_session,'bulk',jsonb_build_object(
        'kind','members','operation','disable','ids',jsonb_build_array(ordinary_id,secondary_id,primary_id),'confirm',true));
    if not (response->'results' @> '[{"result":"protected_or_missing"}]') or
        public.stratops_member_session(ordinary_session,false) is not null then raise exception 'Bulk suspension failed'; end if;
    perform public.stratops_audience_directory(replacement_session,'reactivate',jsonb_build_object('kind','members','id',ordinary_id,'confirm',true));
    if public.stratops_member_session(ordinary_session,false) is not null or
        not exists(select 1 from public.stratops_members where id=ordinary_id and suspended_at is null) or
        not exists(select 1 from public.stratops_audience_audit where actor_id=primary_id and target_id=ordinary_id and action='reactivate' and result='ok') then
        raise exception 'Reinstatement session or audit state incorrect';
    end if;
    insert into public.stratops_audience_audit(actor_id,action,target_id,result)
        values(primary_id,'suppress',protected_subscriber,'ok');
    response := public.stratops_audience_directory(replacement_session,'audit');
    if not (response @> jsonb_build_array(
        jsonb_build_object('actor_id',primary_id,'actor_name','Primary','actor_email','directory-primary@example.test',
            'action','suppress','target_id',protected_subscriber,'target_name',null,'target_email','suppressed@example.test'),
        jsonb_build_object('actor_id',primary_id,'action','revoke_session','target_id',secondary_id,
            'target_name','Secondary','target_email','directory-secondary@example.test'),
        jsonb_build_object('actor_id',primary_id,'action','subscribe','target_id',pending_id,
            'target_name','Secondary','target_email','directory-secondary@example.test')))
        or public.stratops_audience_directory(repeat('0',64),'audit') is not null
        then raise exception 'Audit identity resolution or authorization failed: %',response; end if;
end;
$$;
rollback;
