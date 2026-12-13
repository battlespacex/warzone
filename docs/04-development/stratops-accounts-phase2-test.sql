-- Run only in a disposable test database after both StratOps migrations.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
    relation_name text;
    fn text;
begin
    foreach relation_name in array array['stratops_members', 'stratops_member_sessions',
        'stratops_member_challenges', 'stratops_member_admin']
    loop
        if has_table_privilege('anon', 'public.' || relation_name, 'SELECT') or
           has_table_privilege('authenticated', 'public.' || relation_name, 'SELECT') or
           has_table_privilege('service_role', 'public.' || relation_name, 'SELECT') then
            raise exception 'Unexpected direct membership read privilege';
        end if;
    end loop;
    foreach fn in array array['stratops_member_request(text,text,text,text)', 'stratops_member_redeem(text,text,text)',
        'stratops_member_login(text,text,text)', 'stratops_member_session(text,boolean)']
    loop
        if has_function_privilege('anon', 'public.' || fn, 'EXECUTE') or
           has_function_privilege('authenticated', 'public.' || fn, 'EXECUTE') or
           not has_function_privilege('service_role', 'public.' || fn, 'EXECUTE') then
            raise exception 'Unexpected membership RPC privilege';
        end if;
    end loop;
end $$;

update public.stratops_newsletter_budget
set account_utc_day = (now() at time zone 'UTC')::date,
    account_utc_month = date_trunc('month', now() at time zone 'UTC')::date,
    account_daily_attempts = 8, account_monthly_attempts = 98
where singleton;

set local role service_role;
do $$
declare
    email text := gen_random_uuid()::text || '@example.invalid';
    verify_digest text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    reset_digest text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    session_digest text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    old_password text := 'old synthetic password';
    new_password text := 'new synthetic password';
begin
    assert public.stratops_member_request('verify', email, 'Fixture', verify_digest), 'Registration failed';
    assert public.stratops_member_login(email, old_password, session_digest) is null, 'Unverified login succeeded';
    assert public.stratops_member_redeem('verify', verify_digest, old_password), 'Verification failed';
    assert not public.stratops_member_redeem('verify', verify_digest, old_password), 'Challenge was reusable';
    assert public.stratops_member_login(email, old_password, session_digest) is not null, 'Login failed';
    assert public.stratops_member_session(session_digest, false) is not null, 'Session failed';
    assert public.stratops_member_request('recover', email, '', reset_digest), 'Recovery request failed';
    assert public.stratops_member_redeem('recover', reset_digest, new_password), 'Reset failed';
    assert public.stratops_member_session(session_digest, false) is null, 'Reset left a previous session active';
    assert public.stratops_member_login(email, old_password, session_digest) is null, 'Old password worked';
    assert public.stratops_member_login(email, new_password, session_digest) is not null, 'New password failed';
    assert not public.stratops_member_request('verify', 'another-' || email, 'Fixture', verify_digest), 'Quota exceeded';
    perform public.stratops_member_session(session_digest, true);
    if public.stratops_member_session(session_digest, false) is not null then
        raise exception 'Logout failed to revoke session';
    end if;
end $$;

rollback;
