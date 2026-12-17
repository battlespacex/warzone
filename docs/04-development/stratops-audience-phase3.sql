begin;

create table if not exists public.stratops_audience_administrators (
    member_id uuid primary key references public.stratops_members on delete cascade,
    granted_at timestamptz not null default now()
);
create table if not exists public.stratops_audience_campaigns (
    id uuid primary key default gen_random_uuid(),
    digest text not null unique check (digest ~ '^[0-9a-f]{64}$'),
    kind text not null check (kind in ('campaign','test')),
    content jsonb not null check (octet_length(content::text) <= 24000),
    audience_signature text,
    recipient_count integer not null check (recipient_count between 0 and 5000),
    created_by uuid references public.stratops_members on delete set null,
    created_at timestamptz not null default now(),
    approved_at timestamptz
);
create table if not exists public.stratops_audience_deliveries (
    id uuid primary key default gen_random_uuid(),
    campaign_id uuid not null references public.stratops_audience_campaigns on delete cascade,
    subscriber_id uuid references public.stratops_newsletter_subscribers on delete set null,
    consent_at timestamptz,
    status text not null default 'pending' check (status in ('pending','sending','accepted','unconfirmed','skipped')),
    attempted_at timestamptz,
    finished_at timestamptz,
    unique (campaign_id, subscriber_id)
);
create index if not exists stratops_audience_delivery_queue on public.stratops_audience_deliveries(campaign_id, status, id);
create table if not exists public.stratops_audience_audit (
    id bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    actor_id uuid references public.stratops_members on delete set null,
    action text not null,
    target_id uuid
);
alter table public.stratops_audience_administrators enable row level security;
alter table public.stratops_audience_campaigns enable row level security;
alter table public.stratops_audience_deliveries enable row level security;
alter table public.stratops_audience_audit enable row level security;
revoke all on public.stratops_audience_administrators, public.stratops_audience_campaigns,
    public.stratops_audience_deliveries, public.stratops_audience_audit from public, anon, authenticated, service_role;

alter table public.stratops_newsletter_budget
    add column if not exists campaign_utc_day date,
    add column if not exists campaign_utc_month date,
    add column if not exists campaign_daily_attempts integer not null default 0 check (campaign_daily_attempts between 0 and 50),
    add column if not exists campaign_monthly_attempts integer not null default 0 check (campaign_monthly_attempts between 0 and 1000);

create or replace function public.stratops_audience_admin(p_session text, p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
    actor uuid;
    target uuid;
    campaign public.stratops_audience_campaigns%rowtype;
    delivery public.stratops_audience_deliveries%rowtype;
    budget public.stratops_newsletter_budget%rowtype;
    today date := (now() at time zone 'UTC')::date;
    month_start date := date_trunc('month', today::timestamp)::date;
    daily_used integer;
    monthly_used integer;
    recipient jsonb;
    audience jsonb;
    signature text;
    count_expected integer;
    search_text text := lower(left(coalesce(p_data->>'search',''), 100));
    filter_text text := coalesce(p_data->>'filter', 'all');
    page_offset integer := greatest(0, least(5000, coalesce((p_data->>'offset')::integer,0)));
    response jsonb;
begin
    -- Phase 2 claims the shared quota row before taking member locks.
    if p_action in ('review','approve','test_send','reserve') then
        select * into strict budget from public.stratops_newsletter_budget where singleton for update;
    end if;
    -- Lock the principal for each operation. Session replacement, disable and role revocation serialize here.
    select m.id into actor
    from public.stratops_member_sessions s
    join public.stratops_members m on m.id = s.member_id
    join public.stratops_audience_administrators a on a.member_id = m.id
    where s.digest = p_session and s.expires_at > now() and m.verified_at is not null and m.suspended_at is null
    for share of s, m, a;
    if actor is null then return null; end if;
    if p_action = 'authorize' then return '{"authorized":true}'::jsonb; end if;

    if p_action = 'overview' then
        select * into strict budget from public.stratops_newsletter_budget where singleton;
        daily_used := case when budget.campaign_utc_day = today then budget.campaign_daily_attempts else 0 end;
        monthly_used := case when budget.campaign_utc_month = month_start then budget.campaign_monthly_attempts else 0 end;
        return jsonb_build_object(
            'members', (select jsonb_build_object('total',count(*), 'verified',count(verified_at),
                'unverified',count(*) filter(where verified_at is null),
                'active',count(*) filter(where verified_at is not null and suspended_at is null),
                'disabled',count(suspended_at), 'recent',count(*) filter(where created_at > now()-interval '7 days'))
                from public.stratops_members),
            'subscribers', (select jsonb_build_object('total',count(*), 'active',count(*) filter(where status='active'),
                'pending',count(*) filter(where status='pending'), 'unsubscribed',count(*) filter(where status='unsubscribed'),
                'suppressed',count(*) filter(where status='suppressed'), 'recent',count(*) filter(where consent_at > now()-interval '7 days'))
                from public.stratops_newsletter_subscribers),
            'budget', jsonb_build_object('campaignToday',daily_used,'campaignMonth',monthly_used,'campaignRemaining',least(50-daily_used,1000-monthly_used),
                'newsletterToday',case when budget.utc_day=today then budget.daily_attempts else 0 end,
                'newsletterMonth',case when budget.utc_month=month_start then budget.monthly_attempts else 0 end,
                'accountToday',case when budget.account_utc_day=today then budget.account_daily_attempts else 0 end,
                'accountMonth',case when budget.account_utc_month=month_start then budget.account_monthly_attempts else 0 end));
    end if;
    if p_action = 'members' then
        return (select coalesce(jsonb_agg(row_data), '[]'::jsonb) from (
            select m.id,m.email,m.display_name,m.created_at,m.verified_at,m.suspended_at,m.last_sign_in_at,
                s.expires_at as session_expires_at, a.member_id is not null as administrator
            from public.stratops_members m
            left join public.stratops_member_sessions s on s.member_id=m.id and s.expires_at>now()
            left join public.stratops_audience_administrators a on a.member_id=m.id
            where (strpos(m.email,search_text)>0 or strpos(lower(m.display_name),search_text)>0)
                and (filter_text='all' or filter_text='active' and m.suspended_at is null and m.verified_at is not null
                    or filter_text='disabled' and m.suspended_at is not null
                    or filter_text='verified' and m.verified_at is not null
                    or filter_text='pending' and m.verified_at is null)
            order by m.created_at desc,m.id limit 25 offset page_offset) row_data);
    end if;
    if p_action = 'subscribers' then
        return (select coalesce(jsonb_agg(row_data), '[]'::jsonb) from (
            select id,email,status,signup_source,consent_version,consent_at,confirmed_at,unsubscribed_at,created_at,updated_at
            from public.stratops_newsletter_subscribers where strpos(email,search_text)>0
                and (filter_text='all' or status=filter_text)
            order by consent_at desc,id limit 25 offset page_offset) row_data);
    end if;
    if p_action = 'audit' then
        return (select coalesce(jsonb_agg(row_data), '[]'::jsonb) from (
            select created_at, actor_id, action, target_id from public.stratops_audience_audit
            where created_at >= now() - interval '90 days' order by id desc limit 25 offset page_offset) row_data);
    end if;
    if p_action = 'campaign' then
        return (select coalesce(jsonb_agg(row_data), '[]'::jsonb) from (
            select c.id,c.kind,c.content->>'subject' as subject,c.created_at,c.approved_at,c.recipient_count,
                case when c.approved_at is null then 'review'
                    when c.approved_at<=now()-interval '30 days' then 'expired'
                    when exists (select 1 from public.stratops_audience_deliveries where campaign_id=c.id and status='sending'
                        and attempted_at>now()-interval '5 minutes') then 'sending'
                    when exists (select 1 from public.stratops_audience_deliveries where campaign_id=c.id and status='pending') then 'pending'
                    else 'finished' end as state,
                (select coalesce(jsonb_object_agg(d.status,d.total), '{}'::jsonb) from (
                    select case when status='sending' and attempted_at < now()-interval '5 minutes' then 'unconfirmed' else status end as status,
                        count(*) as total from public.stratops_audience_deliveries where campaign_id=c.id group by 1) d) as outcomes
            from public.stratops_audience_campaigns c where c.created_at >= now()-interval '90 days'
            order by c.created_at desc,c.id limit 25 offset page_offset) row_data);
    end if;

    target := (p_data->>'id')::uuid;
    if p_action='draft' then
        return coalesce((select jsonb_build_object('content',content) from public.stratops_audience_campaigns
            where id=target and kind='campaign' and approved_at is null),'{"error":"review_required"}'::jsonb);
    end if;
    if p_action in ('disable','reactivate','revoke_session') then
        -- Administrator accounts are managed by the owner in SQL, including offboarding.
        if exists(select 1 from public.stratops_audience_administrators where member_id=target) then
            return '{"error":"protected_or_missing"}'::jsonb;
        end if;
        perform 1 from public.stratops_members where id=target for update;
        if not found or exists(select 1 from public.stratops_audience_administrators where member_id=target) then
            return '{"error":"protected_or_missing"}'::jsonb;
        end if;
        if p_action='disable' then
            update public.stratops_members set suspended_at=coalesce(suspended_at,now()) where id=target;
            delete from public.stratops_member_challenges where member_id=target;
        elsif p_action='reactivate' then
            update public.stratops_members set suspended_at=null where id=target;
        end if;
        delete from public.stratops_member_sessions where member_id=target;
    elsif p_action='suppress' then
        update public.stratops_newsletter_subscribers set status='suppressed', updated_at=now(),
            confirmation_digest=null, confirmation_expires_at=null where id=target;
        if not found then return '{"error":"protected_or_missing"}'::jsonb; end if;
    elsif p_action in ('review','approve') then
        select coalesce(jsonb_agg(jsonb_build_object('id',id,'consent_at',consent_at) order by id),'[]'::jsonb)
        into audience from (
            select id,consent_at from public.stratops_newsletter_subscribers
            where status='active' and consent_version='stratops-newsletter-v1' and confirmed_at>=consent_at
                and (unsubscribed_at is null or confirmed_at>unsubscribed_at)
            limit 5001
        ) eligible;
        count_expected := jsonb_array_length(audience);
        if count_expected>5000 then return '{"error":"audience_limit"}'::jsonb; end if;
        signature := encode(pg_catalog.sha256(convert_to(audience::text,'UTF8')),'hex');
        if p_action='review' then
            delete from public.stratops_audience_campaigns where id in (
                select id from public.stratops_audience_campaigns where created_at<now()-interval '90 days' limit 5);
            if (select count(*) from public.stratops_audience_campaigns where kind='campaign' and created_at>=now()-interval '90 days')>=100 then
                return '{"error":"campaign_limit"}'::jsonb;
            end if;
            insert into public.stratops_audience_campaigns(digest,kind,content,audience_signature,recipient_count,created_by)
            values (p_data->>'digest','campaign',p_data->'content',signature,count_expected,actor)
            on conflict(digest) do update set audience_signature=excluded.audience_signature,
                recipient_count=excluded.recipient_count, created_at=now()
            where stratops_audience_campaigns.approved_at is null
            returning id into target;
            if target is null then return '{"error":"duplicate_campaign"}'::jsonb; end if;
            response := jsonb_build_object('id',target,'recipientCount',count_expected,'reviewVersion',signature);
        else
            select * into campaign from public.stratops_audience_campaigns where id=target and kind='campaign' for update;
            if not found or campaign.approved_at is not null or campaign.created_at <= now()-interval '24 hours' then
                return '{"error":"review_required"}'::jsonb;
            end if;
            if count_expected=0 or count_expected is distinct from (p_data->>'count')::integer
               or signature is distinct from campaign.audience_signature
               or signature is distinct from (p_data->>'reviewVersion') then
                return '{"error":"audience_changed"}'::jsonb;
            end if;
            if (select count(*) from public.stratops_audience_campaigns c where c.approved_at > now()-interval '30 days'
                and exists(select 1 from public.stratops_audience_deliveries d where d.campaign_id=c.id and d.status='pending')) >= 2 then
                return '{"error":"active_campaign_limit"}'::jsonb;
            end if;
            update public.stratops_audience_campaigns set approved_at=now() where id=target;
            insert into public.stratops_audience_deliveries(campaign_id, subscriber_id, consent_at)
            select target,id,consent_at from jsonb_to_recordset(audience) as a(id uuid,consent_at timestamptz);
        end if;
    elsif p_action in ('test_send','reserve') then
        daily_used := case when budget.campaign_utc_day=today then budget.campaign_daily_attempts else 0 end;
        monthly_used := case when budget.campaign_utc_month=month_start then budget.campaign_monthly_attempts else 0 end;
        if daily_used>=50 or monthly_used>=1000 then return '{"error":"quota"}'::jsonb; end if;
        if p_action='test_send' then
            delete from public.stratops_audience_campaigns where id in (
                select id from public.stratops_audience_campaigns where created_at<now()-interval '90 days' limit 5);
            insert into public.stratops_audience_campaigns(digest,kind,content,recipient_count,created_by,approved_at)
            values (p_data->>'digest','test',p_data->'content',1,actor,now())
            on conflict(digest) do nothing returning * into campaign;
            if not found then return '{"error":"duplicate_test"}'::jsonb; end if;
            insert into public.stratops_audience_deliveries(campaign_id) values(campaign.id) returning * into delivery;
        else
            select * into campaign from public.stratops_audience_campaigns where id=target and kind='campaign'
                and approved_at>now()-interval '30 days' for update;
            if not found then return '{"error":"review_required"}'::jsonb; end if;
            if exists(select 1 from public.stratops_audience_deliveries where campaign_id=target
                and status='sending' and attempted_at>now()-interval '5 minutes') then return '{"error":"busy"}'::jsonb; end if;
            update public.stratops_audience_deliveries d set status='skipped',finished_at=now()
            where d.campaign_id=target and d.status='pending' and not exists(
                select 1 from public.stratops_newsletter_subscribers n where n.id=d.subscriber_id and n.status='active'
                  and n.consent_version='stratops-newsletter-v1' and n.consent_at=d.consent_at and n.confirmed_at>=n.consent_at
                  and (n.unsubscribed_at is null or n.confirmed_at>n.unsubscribed_at));
            select * into delivery from public.stratops_audience_deliveries where campaign_id=target and status='pending' order by id limit 1 for update;
            if not found then return '{"complete":true}'::jsonb; end if;
        end if;
        update public.stratops_audience_deliveries set status='sending',attempted_at=now() where id=delivery.id;
        update public.stratops_newsletter_budget set campaign_utc_day=today,campaign_utc_month=month_start,
            campaign_daily_attempts=daily_used+1,campaign_monthly_attempts=monthly_used+1 where singleton;
        response := jsonb_build_object('deliveryId',delivery.id,'content',campaign.content);
        target := delivery.id;
    elsif p_action='recipient' then
        -- A second check occurs immediately before handoff to SMTP.
        select jsonb_build_object('id',n.id,'email',n.email) into recipient
        from public.stratops_audience_deliveries d join public.stratops_newsletter_subscribers n on n.id=d.subscriber_id
        where d.id=target and d.status='sending' and n.status='active' and n.consent_version='stratops-newsletter-v1' and n.consent_at=d.consent_at
            and n.confirmed_at>=n.consent_at and (n.unsubscribed_at is null or n.confirmed_at>n.unsubscribed_at);
        return coalesce(recipient,'{}'::jsonb);
    elsif p_action='settle' and p_data->>'outcome' in ('accepted','unconfirmed','skipped') then
        update public.stratops_audience_deliveries set status=p_data->>'outcome',finished_at=now()
        where id=target and status='sending';
        if not found then return '{"error":"already_settled"}'::jsonb; end if;
    else
        return '{"error":"invalid_action"}'::jsonb;
    end if;
    delete from public.stratops_audience_audit where id in (
        select id from public.stratops_audience_audit where created_at<now()-interval '90 days' order by id limit 100);
    insert into public.stratops_audience_audit(actor_id,action,target_id) values(actor,p_action,target);
    return coalesce(response,'{"ok":true}'::jsonb);
end;
$$;

revoke all on function public.stratops_audience_admin(text,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.stratops_audience_admin(text,text,jsonb) to service_role;
commit;
