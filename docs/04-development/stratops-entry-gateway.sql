begin;

create table if not exists public.stratops_entry_launches (
    nonce text primary key,
    expires_at timestamptz not null
);

alter table public.stratops_entry_launches enable row level security;
revoke all on public.stratops_entry_launches from public, anon, authenticated, service_role;

create or replace function public.stratops_consume_entry_launch(p_nonce text, p_expires bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    current_time_utc timestamptz;
    expiration timestamptz;
begin
    if p_nonce is null or p_nonce !~ '^[A-Za-z0-9_-]{32}$' or p_expires is null then
        return false;
    end if;

    -- Serialize the storage cap and atomic replay check across API instances.
    perform pg_catalog.pg_advisory_xact_lock(1714639509, 1);
    current_time_utc := pg_catalog.clock_timestamp();
    if p_expires <= pg_catalog.date_part('epoch', current_time_utc)
        or p_expires > pg_catalog.date_part('epoch', current_time_utc) + 60 then
        return false;
    end if;
    expiration := pg_catalog.to_timestamp(p_expires);

    delete from public.stratops_entry_launches where expires_at <= current_time_utc;
    if (select count(*) from public.stratops_entry_launches) >= 240 then
        return false;
    end if;
    insert into public.stratops_entry_launches(nonce, expires_at) values (p_nonce, expiration)
        on conflict (nonce) do nothing;
    return found;
end;
$$;

revoke all on function public.stratops_consume_entry_launch(text, bigint) from public, anon, authenticated;
grant execute on function public.stratops_consume_entry_launch(text, bigint) to service_role;

commit;
