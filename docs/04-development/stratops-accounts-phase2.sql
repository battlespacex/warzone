begin;

-- StratOps memberships deliberately have no foreign key to auth.users or billing.
create table public.stratops_members (
    id uuid primary key default gen_random_uuid(),
    email text not null unique check (email = lower(btrim(email)) and length(email) between 3 and 254),
    display_name text not null check (length(display_name) between 1 and 80),
    password_hash text,
    created_at timestamptz not null default now(),
    registration_consent_at timestamptz not null default now(),
    verified_at timestamptz,
    last_sign_in_at timestamptz,
    suspended_at timestamptz,
    check ((password_hash is null) = (verified_at is null))
);

create table public.stratops_member_challenges (
    member_id uuid not null references public.stratops_members on delete cascade,
    purpose text not null check (purpose in ('verify', 'recover')),
    digest text not null unique check (digest ~ '^[0-9a-f]{64}$'),
    issued_at timestamptz not null default now(),
    expires_at timestamptz not null,
    primary key (member_id, purpose)
);

create table public.stratops_member_sessions (
    member_id uuid primary key references public.stratops_members on delete cascade,
    digest text not null unique check (digest ~ '^[0-9a-f]{64}$'),
    expires_at timestamptz not null
);

alter table public.stratops_members enable row level security;
alter table public.stratops_member_challenges enable row level security;
alter table public.stratops_member_sessions enable row level security;
revoke all on public.stratops_members, public.stratops_member_challenges, public.stratops_member_sessions
    from public, anon, authenticated, service_role;

-- The existing newsletter row serializes reservations across API instances.
-- Newsletter keeps its 10/day and 100/month allocation. Accounts reserve up
-- to another 10/day and 100/month, so the combined ceiling is 20/200.
alter table public.stratops_newsletter_budget
    add column account_utc_day date,
    add column account_utc_month date,
    add column account_daily_attempts integer not null default 0 check (account_daily_attempts between 0 and 10),
    add column account_monthly_attempts integer not null default 0 check (account_monthly_attempts between 0 and 100);

create function public.stratops_member_request(p_purpose text, p_email text, p_name text, p_digest text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
    budget public.stratops_newsletter_budget%rowtype;
    member public.stratops_members%rowtype;
    today date := (now() at time zone 'UTC')::date;
    month_start date := date_trunc('month', today::timestamp)::date;
    day_used integer;
    month_used integer;
begin
    if p_purpose is null or p_purpose not in ('verify', 'recover') or p_digest is null or
       p_digest !~ '^[0-9a-f]{64}$' or p_email is null or length(p_email) not between 3 and 254 or
       p_email <> lower(btrim(p_email)) or (p_purpose = 'verify' and
       (p_name is null or length(btrim(p_name)) not between 1 and 80)) then return false; end if;

    select * into strict budget from public.stratops_newsletter_budget where singleton for update;
    day_used := case when budget.account_utc_day = today then budget.account_daily_attempts else 0 end;
    month_used := case when budget.account_utc_month = month_start then budget.account_monthly_attempts else 0 end;
    if day_used >= 10 or month_used >= 100 then return false; end if;

    select * into member from public.stratops_members where email = p_email for update;
    if member.suspended_at is not null or
       (p_purpose = 'verify' and member.verified_at is not null) or
       (p_purpose = 'recover' and member.verified_at is null) or
       exists (select 1 from public.stratops_member_challenges
               where member_id = member.id and purpose = p_purpose and issued_at > now() - interval '15 minutes')
    then return false; end if;

    if member.id is null then
        if (select count(*) from public.stratops_members) >= 3000 then return false; end if;
        insert into public.stratops_members(email, display_name) values (p_email, btrim(p_name)) returning * into member;
    elsif p_purpose = 'verify' then
        update public.stratops_members set display_name = btrim(p_name), registration_consent_at = now() where id = member.id;
    end if;

    update public.stratops_newsletter_budget
    set account_utc_day = today, account_utc_month = month_start,
        account_daily_attempts = day_used + 1, account_monthly_attempts = month_used + 1
    where singleton;
    insert into public.stratops_member_challenges(member_id, purpose, digest, expires_at)
    values (member.id, p_purpose, p_digest, now() + interval '30 minutes')
    on conflict (member_id, purpose) do update
    set digest = excluded.digest, issued_at = excluded.issued_at, expires_at = excluded.expires_at;
    return true;
end;
$$;

create function public.stratops_member_redeem(p_purpose text, p_digest text, p_password text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
    member public.stratops_members%rowtype;
    challenge_member uuid;
begin
    if p_purpose is null or p_purpose not in ('verify', 'recover') or
       p_password is null or length(p_password) < 12 or octet_length(p_password) > 72 then return false; end if;
    select member_id into challenge_member from public.stratops_member_challenges
    where digest = p_digest and purpose = p_purpose and expires_at > now();
    select * into member from public.stratops_members where id = challenge_member for update;
    if member.id is null or member.suspended_at is not null or
       (p_purpose = 'verify') <> (member.verified_at is null) then return false; end if;
    delete from public.stratops_member_challenges
    where member_id = member.id and digest = p_digest and purpose = p_purpose and expires_at > now();
    if not found then return false; end if;

    update public.stratops_members set password_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 12)),
        verified_at = coalesce(verified_at, now()) where id = member.id;
    delete from public.stratops_member_sessions where member_id = member.id;
    return true;
end;
$$;

create function public.stratops_member_login(p_email text, p_password text, p_session text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    member public.stratops_members%rowtype;
    password_matches boolean;
    dummy_hash constant text := '$2a$12$abcdefghijklmnopqrstuu8k5ThCdKAGnhUwtLRcZ0oD.yM1yP6IK';
begin
    if p_password is null or length(p_password) < 12 or octet_length(p_password) > 72 or
       p_session is null or p_session !~ '^[0-9a-f]{64}$' then return null; end if;
    select * into member from public.stratops_members where email = p_email for update;
    password_matches := extensions.crypt(p_password, coalesce(member.password_hash, dummy_hash)) = member.password_hash;
    if password_matches is not true or member.suspended_at is not null or member.verified_at is null
    then return null; end if;
    insert into public.stratops_member_sessions(member_id, digest, expires_at)
    values (member.id, p_session, now() + interval '7 days')
    on conflict (member_id) do update set digest = excluded.digest, expires_at = excluded.expires_at;
    update public.stratops_members set last_sign_in_at = now() where id = member.id;
    return jsonb_build_object('name', member.display_name);
end;
$$;

create function public.stratops_member_session(p_session text, p_logout boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
    if p_logout then
        delete from public.stratops_member_sessions where digest = p_session;
        return null;
    end if;
    return (select jsonb_build_object('name', m.display_name)
        from public.stratops_member_sessions s join public.stratops_members m on m.id = s.member_id
        where s.digest = p_session and s.expires_at > now() and m.suspended_at is null and m.verified_at is not null);
end;
$$;

revoke all on function public.stratops_member_request(text, text, text, text),
    public.stratops_member_redeem(text, text, text), public.stratops_member_login(text, text, text),
    public.stratops_member_session(text, boolean) from public, anon, authenticated;
grant execute on function public.stratops_member_request(text, text, text, text),
    public.stratops_member_redeem(text, text, text), public.stratops_member_login(text, text, text),
    public.stratops_member_session(text, boolean) to service_role;

-- Owner-only reporting via the existing Supabase SQL Editor.
create view public.stratops_member_admin with (security_invoker = true) as
select m.id, m.email, m.display_name, m.created_at, m.registration_consent_at, m.verified_at, m.last_sign_in_at, m.suspended_at,
    (m.verified_at is not null and m.suspended_at is null and
        coalesce(m.last_sign_in_at >= now() - interval '30 days', false)) as active,
    n.status as newsletter_status
from public.stratops_members m left join public.stratops_newsletter_subscribers n on n.email = m.email;
revoke all on public.stratops_member_admin from public, anon, authenticated, service_role;

commit;
