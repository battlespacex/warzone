begin;

create table public.stratops_newsletter_subscribers (
    id uuid primary key default gen_random_uuid(),
    email text not null unique check (email = lower(btrim(email)) and length(email) <= 254),
    status text not null check (status in ('pending', 'active', 'unsubscribed', 'suppressed')),
    signup_source text not null check (signup_source in ('marketing', 'app')),
    consent_version text not null,
    consent_at timestamptz not null,
    confirmed_at timestamptz,
    unsubscribed_at timestamptz,
    confirmation_digest text unique check (confirmation_digest ~ '^[0-9a-f]{64}$'),
    confirmation_expires_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.stratops_newsletter_budget (
    singleton boolean primary key default true check (singleton),
    utc_day date not null,
    utc_month date not null,
    daily_attempts integer not null default 0 check (daily_attempts between 0 and 10),
    monthly_attempts integer not null default 0 check (monthly_attempts between 0 and 100),
    subscriber_count integer not null default 0 check (subscriber_count between 0 and 5000)
);

alter table public.stratops_newsletter_subscribers enable row level security;
alter table public.stratops_newsletter_budget enable row level security;
revoke all on public.stratops_newsletter_subscribers, public.stratops_newsletter_budget
    from public, anon, authenticated, service_role;
grant select, insert, update on public.stratops_newsletter_subscribers, public.stratops_newsletter_budget to service_role;

insert into public.stratops_newsletter_budget (utc_day, utc_month)
values ((now() at time zone 'UTC')::date, date_trunc('month', now() at time zone 'UTC')::date);

create function public.stratops_newsletter_claim(p_email text, p_source text, p_digest text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
    budget public.stratops_newsletter_budget%rowtype;
    subscriber public.stratops_newsletter_subscribers%rowtype;
    utc_today date := (now() at time zone 'UTC')::date;
    utc_month_start date := date_trunc('month', utc_today::timestamp)::date;
    daily_used integer;
    monthly_used integer;
begin
    if p_email is null or p_email <> lower(btrim(p_email)) or length(p_email) > 254
        or p_source is null or p_source not in ('marketing', 'app')
        or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then
        return null;
    end if;

    -- Serialize claims and quota consumption across API processes and restarts.
    select * into strict budget from public.stratops_newsletter_budget where singleton for update;
    daily_used := case when budget.utc_day = utc_today then budget.daily_attempts else 0 end;
    monthly_used := case when budget.utc_month = utc_month_start then budget.monthly_attempts else 0 end;
    if daily_used >= 10 or monthly_used >= 100 then return null; end if;

    select * into subscriber from public.stratops_newsletter_subscribers where email = p_email for update;
    if subscriber.status in ('active', 'suppressed')
        or (subscriber.status = 'pending' and subscriber.consent_at > now() - interval '24 hours')
        or (subscriber.id is null and budget.subscriber_count >= 5000) then
        return null;
    end if;

    update public.stratops_newsletter_budget
    set utc_day = utc_today, utc_month = utc_month_start,
        daily_attempts = daily_used + 1, monthly_attempts = monthly_used + 1,
        subscriber_count = subscriber_count + case when subscriber.id is null then 1 else 0 end
    where singleton;

    insert into public.stratops_newsletter_subscribers (
        email, status, signup_source, consent_version, consent_at, confirmation_digest, confirmation_expires_at
    ) values (p_email, 'pending', p_source, 'stratops-newsletter-v1', now(), p_digest, now() + interval '48 hours')
    on conflict (email) do update
    set status = 'pending', signup_source = excluded.signup_source, consent_version = excluded.consent_version,
        consent_at = excluded.consent_at, confirmation_digest = excluded.confirmation_digest,
        confirmation_expires_at = excluded.confirmation_expires_at, confirmed_at = null, updated_at = now()
    returning id into subscriber.id;
    return subscriber.id;
end;
$$;

create function public.stratops_newsletter_apply(p_action text, p_value text)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
    if p_action = 'confirm' and p_value ~ '^[0-9a-f]{64}$' then
        update public.stratops_newsletter_subscribers
        set status = 'active', confirmed_at = now(), updated_at = now(),
            confirmation_digest = null, confirmation_expires_at = null
        where status = 'pending' and confirmation_digest = p_value and confirmation_expires_at > now();
        return found;
    end if;
    if p_action = 'unsubscribe' then
        update public.stratops_newsletter_subscribers
        set status = 'unsubscribed', unsubscribed_at = now(), updated_at = now(),
            confirmation_digest = null, confirmation_expires_at = null
        where id = p_value::uuid and status in ('pending', 'active');
        return true;
    end if;
    return false;
end;
$$;

revoke all on function public.stratops_newsletter_claim(text, text, text),
    public.stratops_newsletter_apply(text, text) from public, anon, authenticated;
grant execute on function public.stratops_newsletter_claim(text, text, text),
    public.stratops_newsletter_apply(text, text) to service_role;

commit;
