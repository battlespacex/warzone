begin;

-- Redeem and establish a session in the same transaction. Retain the legacy
-- redeem RPC for older clients and the existing password recovery flow.
create or replace function public.stratops_member_verify_session(
    p_digest text, p_password text, p_session text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    target_id uuid;
    member_name text;
    session_expires timestamptz := now() + interval '7 days';
begin
    if p_session is null or p_session !~ '^[0-9a-f]{64}$' then return null; end if;
    select member_id into target_id from public.stratops_member_challenges
    where digest = p_digest and purpose = 'verify' and expires_at > now();
    if target_id is null or not public.stratops_member_redeem('verify', p_digest, p_password)
    then return null; end if;
    insert into public.stratops_member_sessions(member_id, digest, expires_at)
    values (target_id, p_session, session_expires);
    update public.stratops_members set last_sign_in_at = now() where id = target_id
    returning display_name into member_name;
    return jsonb_build_object('name', member_name, 'expiresAt', session_expires);
end;
$$;

revoke all on function public.stratops_member_verify_session(text,text,text) from public, anon, authenticated;
grant execute on function public.stratops_member_verify_session(text,text,text) to service_role;

create or replace function public.stratops_member_session(p_session text, p_logout boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
    if p_logout then
        delete from public.stratops_member_sessions where digest = p_session;
        return null;
    end if;
    return (select jsonb_build_object('name', m.display_name, 'expiresAt', s.expires_at)
        from public.stratops_member_sessions s join public.stratops_members m on m.id = s.member_id
        where s.digest = p_session and s.expires_at > now() and m.suspended_at is null and m.verified_at is not null);
end;
$$;

commit;
