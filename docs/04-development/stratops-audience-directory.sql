-- Run after the newsletter, accounts, and Audience Administration Phase 3 migrations.
-- Safe to rerun on an installed directory. Applying this file does not write to subscriber records.
begin;

create table if not exists public.stratops_audience_directory_settings (
    singleton boolean primary key default true check (singleton),
    primary_admin_id uuid references public.stratops_audience_administrators(member_id) on delete restrict,
    notifications_since timestamptz not null default now()
);
insert into public.stratops_audience_directory_settings(primary_admin_id)
select case when count(*) = 1 then (array_agg(member_id))[1] end
from public.stratops_audience_administrators on conflict do nothing;

create table if not exists public.stratops_audience_notification_reads (
    administrator_id uuid not null references public.stratops_members(id) on delete cascade,
    kind text not null check (kind in ('members','subscribers')),
    record_id uuid not null,
    read_at timestamptz not null default now(),
    primary key (administrator_id,kind,record_id)
);
alter table public.stratops_audience_audit add column if not exists result text;
alter table public.stratops_audience_audit add column if not exists target_kind text
    check (target_kind in ('members','subscribers'));
alter table public.stratops_audience_directory_settings enable row level security;
alter table public.stratops_audience_notification_reads enable row level security;
revoke all on public.stratops_audience_directory_settings, public.stratops_audience_notification_reads
    from public, anon, authenticated, service_role;

create or replace function public.stratops_audience_directory(p_session text, p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    actor uuid;
    target uuid;
    ids uuid[];
    member public.stratops_members%rowtype;
    subscriber public.stratops_newsletter_subscribers%rowtype;
    settings public.stratops_audience_directory_settings%rowtype;
    budget public.stratops_newsletter_budget%rowtype;
    today date := (now() at time zone 'UTC')::date;
    month_start date := date_trunc('month',today::timestamp)::date;
    daily_used integer;
    monthly_used integer;
    audit_id text;
    receipt jsonb;
    results jsonb := '[]';
    rows jsonb;
    counts jsonb;
    operation text := case when p_action = 'bulk' then p_data->>'operation' else p_action end;
    kind text := p_data->>'kind';
    search_text text := lower(left(coalesce(p_data->>'search',''),100));
    filter_text text := coalesce(p_data->>'filter','all');
    page_offset integer := greatest(0,least(5000,coalesce((p_data->>'offset')::integer,0)));
    is_admin boolean;
    outcome text;
    digest text;
    resend_cooldown constant interval := interval '15 minutes';
    confirmation_available_at timestamptz;
    confirmations jsonb := '[]';
begin
    if operation in ('subscribe','send_confirmation') then
        select * into strict budget from public.stratops_newsletter_budget where singleton for update;
    end if;
    -- All directory mutations serialize before locking the actor and affected members.
    if p_action not in ('overview','members','subscribers','audit','review_notifications','confirmation_recipient','confirmation_result') then
        select * into strict settings from public.stratops_audience_directory_settings where singleton for update;
    else
        select * into strict settings from public.stratops_audience_directory_settings where singleton;
    end if;
    select m.id into actor
    from public.stratops_member_sessions s join public.stratops_members m on m.id=s.member_id
    join public.stratops_audience_administrators a on a.member_id=m.id
    where s.digest=p_session and s.expires_at>now() and m.verified_at is not null and m.suspended_at is null
    for share of s,m,a;
    if actor is null then return null; end if;

    if p_action in ('overview','members','subscribers','review_notifications') then
        if p_action = 'review_notifications' then
            if kind is null or kind not in ('members','subscribers')
                or jsonb_typeof(p_data->'ids') is distinct from 'array'
                or jsonb_array_length(p_data->'ids') not between 1 and 25 then return '{"error":"invalid_selection"}'; end if;
            insert into public.stratops_audience_notification_reads(administrator_id,kind,record_id)
            select actor,kind,r.id from (
                select m.id from public.stratops_members m where kind='members' and m.created_at>=settings.notifications_since
                union all
                select n.id from public.stratops_newsletter_subscribers n where kind='subscribers' and n.created_at>=settings.notifications_since
            ) r where (p_data->'ids') ? r.id::text on conflict do nothing;
        end if;
        select jsonb_build_object('members', (
            select count(*) from public.stratops_members m where m.created_at>=settings.notifications_since
            and not exists(select 1 from public.stratops_audience_notification_reads r where r.administrator_id=actor and r.kind='members' and r.record_id=m.id)
        ),'subscribers', (
            select count(*) from public.stratops_newsletter_subscribers n where n.created_at>=settings.notifications_since
            and not exists(select 1 from public.stratops_audience_notification_reads r where r.administrator_id=actor and r.kind='subscribers' and r.record_id=n.id)
        )) into counts;
        if p_action='review_notifications' then return jsonb_build_object('ok',true,'notifications',counts); end if;
    end if;

    if p_action='overview' then
        return public.stratops_audience_admin(p_session,'overview') ||
            jsonb_build_object('notifications',counts,'recentMembers',(
                select coalesce(jsonb_agg(q order by q.created_at desc,q.id),'[]') from (
                    select m.id,m.email,m.created_at,m.created_at>=settings.notifications_since and r.record_id is null as unread
                    from public.stratops_members m left join public.stratops_audience_notification_reads r
                        on r.administrator_id=actor and r.kind='members' and r.record_id=m.id
                    where m.created_at>=now()-interval '7 days' order by m.created_at desc,m.id limit 8
                ) q
            ),'recentSubscribers',(
                select coalesce(jsonb_agg(q order by q.created_at desc,q.id),'[]') from (
                    select n.id,n.email,n.created_at,n.status,n.created_at>=settings.notifications_since and r.record_id is null as unread
                    from public.stratops_newsletter_subscribers n left join public.stratops_audience_notification_reads r
                        on r.administrator_id=actor and r.kind='subscribers' and r.record_id=n.id
                    where n.created_at>=now()-interval '7 days' order by n.created_at desc,n.id limit 8
                ) q
            ));
    elsif p_action='members' then
        select coalesce(jsonb_agg(q order by q.created_at desc,q.id),'[]') into rows from (
            select * from (
                select m.id,m.email,m.display_name,m.created_at,m.verified_at,m.suspended_at,m.last_sign_in_at,
                    s.expires_at as session_expires_at, a.member_id is not null as administrator,
                    coalesce(settings.primary_admin_id=m.id,false) or m.id=actor as protected,
                    settings.primary_admin_id is not null as admin_management,
                    coalesce(n.status,'none') as subscription_status,
                    case when n.status='pending' and n.consent_version='stratops-newsletter-v1'
                        and (n.unsubscribed_at is null or n.unsubscribed_at<n.consent_at)
                        then n.updated_at+resend_cooldown end as confirmation_available_at,
                    m.created_at>=settings.notifications_since and r.record_id is null as unread
                from public.stratops_members m
                left join public.stratops_member_sessions s on s.member_id=m.id and s.expires_at>now()
                left join public.stratops_audience_administrators a on a.member_id=m.id
                left join public.stratops_newsletter_subscribers n on n.email=m.email
                left join public.stratops_audience_notification_reads r on r.administrator_id=actor and r.kind='members' and r.record_id=m.id
                where strpos(m.email,search_text)>0 or strpos(lower(m.display_name),search_text)>0
            ) m
            where (filter_text='all' or filter_text='active' and verified_at is not null and suspended_at is null
                or filter_text='disabled' and suspended_at is not null or filter_text='verified' and verified_at is not null
                or filter_text='pending' and verified_at is null)
            and (coalesce(p_data->>'role','all')='all' or administrator=(p_data->>'role'='admin'))
            and (coalesce(p_data->>'verification','all')='all' or (verified_at is not null)=(p_data->>'verification'='verified'))
            and (coalesce(p_data->>'subscription','all')='all' or subscription_status=p_data->>'subscription')
            and (coalesce(p_data->>'unread','false')<>'true' or unread)
            order by created_at desc,id limit 25 offset page_offset
        ) q;
    elsif p_action='subscribers' then
        select coalesce(jsonb_agg(q order by q.consent_at desc,q.id),'[]') into rows from (
            select n.id,n.email,n.status,n.signup_source,n.consent_version,n.consent_at,n.confirmed_at,n.unsubscribed_at,
                case when n.status='pending' and n.consent_version='stratops-newsletter-v1'
                    and (n.unsubscribed_at is null or n.unsubscribed_at<n.consent_at)
                    then n.updated_at+resend_cooldown end as confirmation_available_at,
                n.created_at,n.updated_at,n.created_at>=settings.notifications_since and r.record_id is null as unread
            from public.stratops_newsletter_subscribers n left join public.stratops_audience_notification_reads r
                on r.administrator_id=actor and r.kind='subscribers' and r.record_id=n.id
            where strpos(n.email,search_text)>0 and (filter_text='all' or n.status=filter_text)
                and (coalesce(p_data->>'unread','false')<>'true' or (n.created_at>=settings.notifications_since and r.record_id is null))
            order by n.consent_at desc,n.id limit 25 offset page_offset
        ) q;
    elsif p_action='audit' then
        with audit_page as (
            select id,created_at,actor_id,action,target_id,result,target_kind from public.stratops_audience_audit
            where created_at>=now()-interval '90 days' order by id desc limit 25 offset page_offset
        )
        select coalesce(jsonb_agg(q order by q.id desc),'[]') into rows from (
            select a.id,a.created_at,a.actor_id,a.action,a.target_id,a.result,
                administrator.display_name as actor_name, administrator.email as actor_email,
                case when member_target.id is null then subscriber_member.display_name
                    when subscriber_target.id is null then member_target.display_name end as target_name,
                case when member_target.id is null then subscriber_target.email
                    when subscriber_target.id is null then member_target.email end as target_email
            from audit_page a
            left join public.stratops_members administrator on administrator.id=a.actor_id
            left join public.stratops_members member_target on member_target.id=a.target_id and (
                a.target_kind='members' or a.target_kind is null and a.action in
                    ('disable','reactivate','revoke_session','promote','demote','subscribe','unsubscribe','send_confirmation'))
            left join public.stratops_audience_deliveries delivery on delivery.id=a.target_id
                and a.action in ('reserve','settle')
            left join public.stratops_newsletter_subscribers subscriber_target on subscriber_target.id=case
                when a.action in ('reserve','settle') then delivery.subscriber_id else a.target_id end and (
                a.target_kind='subscribers' or a.target_kind is null and a.action in
                    ('suppress','subscribe','unsubscribe','send_confirmation','reserve','settle'))
            left join public.stratops_members subscriber_member on subscriber_member.email=subscriber_target.email
        ) q;
        return rows;
    end if;
    if p_action in ('members','subscribers') then
        return jsonb_build_object('rows',rows,'notifications',counts,'confirmation_clock',now());
    end if;

    if p_action='confirmation_recipient' then
        return (select jsonb_build_object('id',n.id,'email',n.email)
            from public.stratops_newsletter_subscribers n
            join public.stratops_audience_audit a on a.id::text=p_data->>'id'
            where n.id::text=p_data->>'subscriber' and n.status='pending'
                and n.confirmation_digest=p_data->>'digest' and n.confirmation_expires_at>now()
                and n.consent_version='stratops-newsletter-v1' and (n.unsubscribed_at is null or n.unsubscribed_at<n.consent_at)
                and a.actor_id=actor and a.result='confirmation_reserved' and a.action in ('subscribe','send_confirmation')
                and (a.target_id=n.id or exists(select 1 from public.stratops_members m where m.id=a.target_id and m.email=n.email)));
    end if;
    if p_action='confirmation_result' then
        update public.stratops_audience_audit set result=case p_data->>'outcome'
            when 'sent' then 'confirmation_sent' when 'cancelled' then 'confirmation_cancelled' else 'delivery_unconfirmed' end
        where id::text=p_data->>'id' and actor_id=actor and result='confirmation_reserved'
            and action in ('subscribe','send_confirmation');
        return jsonb_build_object('ok',found);
    end if;
    if p_data->'confirm' is distinct from 'true'::jsonb then return '{"error":"confirmation_required"}'; end if;
    if p_action='bulk' then
        if jsonb_typeof(p_data->'ids') is distinct from 'array' or jsonb_array_length(p_data->'ids') not between 1 and 25
            or operation is null or operation not in ('subscribe','unsubscribe','disable','reactivate','revoke_session') then
            return '{"error":"invalid_selection"}';
        end if;
        select array_agg(distinct value::uuid order by value::uuid) into ids from jsonb_array_elements_text(p_data->'ids');
    else
        ids := array[(p_data->>'id')::uuid];
    end if;
    if operation is null or operation not in ('promote','demote','disable','reactivate','revoke_session','subscribe','unsubscribe','send_confirmation','suppress')
        or ids is null or array_position(ids,null) is not null
        or kind is null or kind not in ('members','subscribers')
        or kind='subscribers' and operation not in ('subscribe','unsubscribe','send_confirmation','suppress')
        or kind='members' and operation='suppress' then return '{"error":"invalid_selection"}'; end if;

    foreach target in array ids loop
        outcome := 'ok';
        receipt := null;
        confirmation_available_at := null;
        digest := case when p_action='bulk' then p_data->'digests'->>target::text else p_data->>'digest' end;
        begin
            if kind='members' then select * into member from public.stratops_members where id=target for update; end if;
            if kind='members' and member.id is null then
                outcome := 'protected_or_missing';
            elsif operation in ('promote','demote','disable','reactivate','revoke_session') then
                is_admin := exists(select 1 from public.stratops_audience_administrators where member_id=target);
                if target=actor or target=settings.primary_admin_id or
                    settings.primary_admin_id is null and (is_admin or operation='promote') then
                    outcome := 'protected_or_missing';
                elsif operation in ('demote','disable') and is_admin and member.suspended_at is null
                    and member.verified_at is not null and (
                        select count(*) from public.stratops_audience_administrators a join public.stratops_members m on m.id=a.member_id
                        where m.verified_at is not null and m.suspended_at is null
                    )<=1 then
                    outcome := 'last_administrator';
                elsif operation='promote' and (member.verified_at is null or member.suspended_at is not null) then
                    outcome := 'member_ineligible';
                elsif (operation='promote' and is_admin) or (operation='demote' and not is_admin)
                    or (operation='disable' and member.suspended_at is not null)
                    or (operation='reactivate' and member.suspended_at is null) then
                    outcome := 'unchanged';
                else
                    if operation='promote' then insert into public.stratops_audience_administrators(member_id) values(target);
                    elsif operation='demote' then delete from public.stratops_audience_administrators where member_id=target;
                    elsif operation='disable' then
                        update public.stratops_members set suspended_at=now() where id=target;
                        delete from public.stratops_member_challenges where member_id=target;
                    elsif operation='reactivate' then update public.stratops_members set suspended_at=null where id=target;
                    end if;
                    delete from public.stratops_member_sessions where member_id=target;
                    if operation='revoke_session' and not found then outcome := 'unchanged'; end if;
                end if;
            else
                select * into subscriber from public.stratops_newsletter_subscribers n
                where (kind='members' and n.email=member.email) or (kind='subscribers' and n.id=target) for update;
                if subscriber.status='suppressed' then outcome := 'suppressed';
                elsif operation='unsubscribe' then
                    if subscriber.status in ('pending','active') then
                        perform public.stratops_newsletter_apply('unsubscribe',subscriber.id::text);
                    else outcome := 'unchanged'; end if;
                elsif operation='suppress' then
                    if subscriber.id is null then outcome := 'protected_or_missing';
                    else update public.stratops_newsletter_subscribers set status='suppressed', updated_at=now(),
                        confirmation_digest=null,confirmation_expires_at=null where id=subscriber.id; end if;
                elsif subscriber.status='active' then outcome := 'unchanged';
                elsif subscriber.status is distinct from 'pending' or subscriber.consent_version <> 'stratops-newsletter-v1'
                    or subscriber.unsubscribed_at>=subscriber.consent_at then outcome := 'consent_required';
                elsif digest is null or digest !~ '^[a-f0-9]{64}$' then
                    outcome := 'confirmation_required';
                elsif subscriber.updated_at+resend_cooldown>now() then
                    outcome := 'confirmation_cooldown';
                    confirmation_available_at := subscriber.updated_at+resend_cooldown;
                else
                    daily_used := case when budget.utc_day=today then budget.daily_attempts else 0 end;
                    monthly_used := case when budget.utc_month=month_start then budget.monthly_attempts else 0 end;
                    if daily_used>=10 or monthly_used>=100 then outcome := 'quota';
                    else
                        update public.stratops_newsletter_budget set utc_day=today,utc_month=month_start,
                            daily_attempts=daily_used+1,monthly_attempts=monthly_used+1 where singleton returning * into budget;
                        update public.stratops_newsletter_subscribers set confirmation_digest=digest,
                            confirmation_expires_at=now()+interval '48 hours', updated_at=now() where id=subscriber.id;
                        receipt := jsonb_build_object('id',subscriber.id);
                        outcome := 'confirmation_reserved';
                    end if;
                end if;
            end if;
        exception when check_violation or foreign_key_violation or unique_violation then
            outcome := 'failed';
            receipt := null;
        end;
        insert into public.stratops_audience_audit(actor_id,action,target_id,result,target_kind)
        values(actor,operation,target,outcome,kind) returning id::text into audit_id;
        results := results || jsonb_build_array(jsonb_build_object('id',target,'result',outcome) ||
            case when confirmation_available_at is not null then jsonb_build_object('confirmation_available_at',confirmation_available_at)
                else '{}'::jsonb end);
        if receipt is not null then
            confirmations := confirmations || jsonb_build_array(jsonb_build_object('target',target,'recipient',receipt,'auditId',audit_id));
        end if;
    end loop;
    return jsonb_build_object('ok',true,'results',results,'confirmations',confirmations);
end;
$$;
revoke all on function public.stratops_audience_directory(text,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.stratops_audience_directory(text,text,jsonb) to service_role;
commit;
