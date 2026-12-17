-- Run as owner against an empty disposable database with Supabase roles.
-- Apply Phase 1, Phase 2 and Phase 3 first. Never run against production.
begin;
do $$
declare
    admin_id uuid;
    member_id uuid;
    selected_subscriber uuid;
    second_subscriber uuid;
    campaign_id uuid;
    receipt_id uuid;
    admin_session text := repeat('a',64);
    member_session text := repeat('b',64);
    reviewed jsonb;
    result jsonb;
    approval jsonb;
    staged_message jsonb := '{"subject":"Fixture only"}';
    today date := (now() at time zone 'UTC')::date;
begin
    if exists(select 1 from public.stratops_members) or exists(select 1 from public.stratops_newsletter_subscribers) then
        raise exception 'Fixture requires an empty database';
    end if;
    if has_function_privilege('anon','public.stratops_audience_admin(text,text,jsonb)','execute')
       or has_function_privilege('authenticated','public.stratops_audience_admin(text,text,jsonb)','execute')
       or not has_function_privilege('service_role','public.stratops_audience_admin(text,text,jsonb)','execute')
       or has_table_privilege('service_role','public.stratops_audience_deliveries','select') then
        raise exception 'Audience grants are incorrect';
    end if;

    insert into public.stratops_members(email,display_name,password_hash,verified_at,registration_consent_at)
    values ('administrator@example.test','Administrator','fixture-hash',now(),now()) returning id into admin_id;
    insert into public.stratops_members(email,display_name,password_hash,verified_at,registration_consent_at)
    values ('member@example.test','Field member','fixture-hash',now(),now()) returning id into member_id;
    insert into public.stratops_member_sessions(member_id,digest,expires_at)
    values (admin_id,admin_session,now()+interval '1 hour'), (member_id,member_session,now()+interval '1 hour');
    insert into public.stratops_audience_administrators(member_id) values(admin_id);
    if public.stratops_audience_admin(member_session,'overview') is not null
       or public.stratops_audience_admin(member_session,'disable',jsonb_build_object('id',admin_id)) is not null then
        raise exception 'Ordinary member authorized';
    end if;
    result := public.stratops_audience_admin(admin_session,'members','{"search":"field","filter":"active"}');
    if jsonb_array_length(result)<>1 or (result->0->>'id')::uuid is distinct from member_id
       or (result->0) ?| array['password_hash','digest','token'] then
        raise exception 'Member search returned incorrect fields';
    end if;
    perform public.stratops_audience_admin(admin_session,'disable',jsonb_build_object('id',member_id));
    if exists(select 1 from public.stratops_member_sessions where digest=member_session)
       or not exists(select 1 from public.stratops_members where id=member_id and suspended_at is not null) then
        raise exception 'Disable did not suspend and revoke';
    end if;
    perform public.stratops_audience_admin(admin_session,'reactivate',jsonb_build_object('id',member_id));
    if exists(select 1 from public.stratops_members where id=member_id and suspended_at is not null) then
        raise exception 'Account remained disabled';
    end if;
    insert into public.stratops_member_sessions(member_id,digest,expires_at)
    values (member_id,member_session,now()+interval '1 hour');
    perform public.stratops_audience_admin(admin_session,'revoke_session',jsonb_build_object('id',member_id));
    if exists(select 1 from public.stratops_member_sessions where digest=member_session) then
        raise exception 'Session was not revoked';
    end if;

    insert into public.stratops_newsletter_subscribers(email,status,signup_source,consent_version,consent_at,confirmed_at)
    values ('first@example.test','active','marketing','stratops-newsletter-v1',now(),now()) returning id into selected_subscriber;
    insert into public.stratops_newsletter_subscribers(email,status,signup_source,consent_version,consent_at,confirmed_at)
    values ('second@example.test','active','app','stratops-newsletter-v1',now(),now()) returning id into second_subscriber;
    insert into public.stratops_newsletter_subscribers(email,status,signup_source,consent_version,consent_at,confirmed_at,unsubscribed_at)
    values ('pending@example.test','pending','marketing','stratops-newsletter-v1',now(),null,null),
           ('unsubscribed@example.test','unsubscribed','app','stratops-newsletter-v1',now(),now(),now()),
           ('other-consent@example.test','active','app','other',now(),now(),null);
    result := public.stratops_audience_admin(admin_session,'subscribers','{"search":"unsubscribed","filter":"unsubscribed"}');
    if jsonb_array_length(result)<>1 or (result->0) ?| array['confirmation_digest','confirmation_expires_at'] then
        raise exception 'Subscriber search returned incorrect fields';
    end if;
    reviewed := public.stratops_audience_admin(admin_session,'review',jsonb_build_object('digest',repeat('c',64),'content',staged_message));
    campaign_id := (reviewed->>'id')::uuid;
    if campaign_id is null or reviewed->>'recipientCount' is distinct from '2' then
        raise exception 'Ineligible recipient counted';
    end if;
    approval := jsonb_build_object('id',campaign_id,'count',2,'reviewVersion',reviewed->>'reviewVersion');
    result := public.stratops_audience_admin(admin_session,'approve',approval || jsonb_build_object('reviewVersion',repeat('d',64)));
    if result->>'error' is distinct from 'audience_changed' then raise exception 'Invalid audience review accepted'; end if;
    result := public.stratops_audience_admin(admin_session,'approve',approval);
    if result->>'ok' is distinct from 'true' then raise exception 'Campaign approval failed: %', result; end if;
    result := public.stratops_audience_admin(admin_session,'review',jsonb_build_object('digest',repeat('c',64),'content',staged_message));
    if result->>'error' is distinct from 'duplicate_campaign' then raise exception 'Duplicate campaign accepted'; end if;
    perform public.stratops_audience_admin(admin_session,'suppress',jsonb_build_object('id',selected_subscriber));
    result := public.stratops_audience_admin(admin_session,'reserve',approval);
    receipt_id := (result->>'deliveryId')::uuid;
    result := public.stratops_audience_admin(admin_session,'recipient',jsonb_build_object('id',receipt_id));
    if result->>'email' is distinct from 'second@example.test' then raise exception 'Wrong recipient reserved'; end if;
    result := public.stratops_audience_admin(admin_session,'reserve',approval);
    if result->>'error' is distinct from 'busy' then raise exception 'Second reservation escaped serialization'; end if;
    perform public.stratops_newsletter_apply('unsubscribe',second_subscriber::text);
    result := public.stratops_audience_admin(admin_session,'recipient',jsonb_build_object('id',receipt_id));
    if result is distinct from '{}'::jsonb then raise exception 'Late unsubscribe ignored'; end if;
    perform public.stratops_audience_admin(admin_session,'settle',jsonb_build_object('id',receipt_id,'outcome','skipped'));
    result := public.stratops_audience_admin(admin_session,'reserve',approval);
    if result->>'complete' is distinct from 'true' then raise exception 'Settled recipient was requeued'; end if;
    perform public.stratops_audience_admin(admin_session,'campaign');
    perform public.stratops_audience_admin(admin_session,'audit');

    update public.stratops_newsletter_budget set campaign_utc_day=today,campaign_daily_attempts=50;
    result := public.stratops_audience_admin(admin_session,'test_send',jsonb_build_object('digest',repeat('e',64),'content',staged_message));
    if result->>'error' is distinct from 'quota' then raise exception 'Daily quota escaped'; end if;
    update public.stratops_newsletter_budget set campaign_utc_day=today-1,campaign_monthly_attempts=1000;
    result := public.stratops_audience_admin(admin_session,'test_send',jsonb_build_object('digest',repeat('e',64),'content',staged_message));
    if result->>'error' is distinct from 'quota' then raise exception 'Monthly quota escaped'; end if;
    update public.stratops_newsletter_budget set campaign_utc_month=(today-32);
    result := public.stratops_audience_admin(admin_session,'test_send',jsonb_build_object('digest',repeat('e',64),'content',staged_message));
    if result->>'deliveryId' is null then raise exception 'Quota did not reset in a new UTC period'; end if;
    result := public.stratops_audience_admin(admin_session,'test_send',jsonb_build_object('digest',repeat('e',64),'content',staged_message));
    if result->>'error' is distinct from 'duplicate_test' then raise exception 'Duplicate test escaped'; end if;
    update public.stratops_member_sessions set expires_at=now()-interval '1 second' where digest=admin_session;
    if public.stratops_audience_admin(admin_session,'overview') is not null then raise exception 'Expired administrator authorized'; end if;
end;
$$;
rollback;
