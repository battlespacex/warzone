-- Install before deploying the status writer. No existing data or indexes are modified.
begin;
set local lock_timeout = '3s';

create or replace function public.stratops_write_status_feed(p_items jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  input jsonb;
  incoming public.status_feed_items%rowtype;
  existing public.status_feed_items%rowtype;
  matches uuid[];
  inserted_id uuid;
  outcome text;
  counts jsonb := '{}'::jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Expected a status feed array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 250 then
    raise exception 'Status feed batch exceeds 250 rows' using errcode = '22023';
  end if;
  -- Serialize this small writer across overlapping worker processes.
  if not pg_try_advisory_xact_lock(1162841167, 7361) then
    raise exception 'Status feed writer busy' using errcode = '55P03';
  end if;

  for input in select value from jsonb_array_elements(p_items) loop
    begin
      incoming := jsonb_populate_record(null::public.status_feed_items, input);
      incoming.guid := nullif(btrim(incoming.guid), '');
      incoming.url := nullif(btrim(incoming.url), '');
      outcome := null;
      if (incoming.guid is null and incoming.url is null) or incoming.fetched_at is null then
        outcome := 'invalid';
      else
        -- An older client can insert between lookup and insert. A second lookup
        -- after a targetless conflict observes its committed row at READ COMMITTED.
        for attempt in 1..2 loop
          select array_agg(candidate.id) into matches from (
            select id from public.status_feed_items
            where guid = incoming.guid or url = incoming.url
            order by id for update
          ) candidate;
          if cardinality(matches) > 1 then
            outcome := 'identity_conflict';
            exit;
          end if;
          if cardinality(matches) = 1 then
            select * into existing from public.status_feed_items where id = matches[1];
            if (existing.url is not null and incoming.url is not null and existing.url <> incoming.url)
              or (existing.source_id is not null and incoming.source_id is not null and existing.source_id <> incoming.source_id) then
              outcome := 'identity_conflict';
            elsif incoming.fetched_at < existing.fetched_at then
              outcome := 'older';
            elsif incoming.is_status_relevant is not true then
              -- A stale or equally fresh rejected alias cannot hide an accepted row.
              update public.status_feed_items set is_status_relevant = false, updated_at = now(), fetched_at = incoming.fetched_at
                where id = existing.id and is_status_relevant is true and incoming.fetched_at > existing.fetched_at;
              outcome := case when found then 'marked_irrelevant' else 'unchanged' end;
            else
              update public.status_feed_items set
                guid = coalesce(existing.guid, incoming.guid), url = coalesce(existing.url, incoming.url),
                source_id = coalesce(existing.source_id, incoming.source_id),
                source_name = coalesce(existing.source_name, incoming.source_name),
                source_type = coalesce(existing.source_type, incoming.source_type),
                source_category = coalesce(existing.source_category, incoming.source_category),
                title = incoming.title, summary = incoming.summary,
                published_at = least(existing.published_at, incoming.published_at), fetched_at = incoming.fetched_at,
                region = incoming.region, country = incoming.country, lat = incoming.lat, lon = incoming.lon,
                severity = incoming.severity, category = incoming.category, confidence_score = incoming.confidence_score,
                is_status_relevant = true, raw = incoming.raw, updated_at = now()
              where id = existing.id;
              outcome := 'updated';
            end if;
            exit;
          end if;
          if incoming.is_status_relevant is not true then
            outcome := 'unchanged';
            exit;
          end if;
          insert into public.status_feed_items
            (guid, url, source_id, source_name, source_type, source_category, title, summary, published_at,
             fetched_at, region, country, lat, lon, severity, category, confidence_score, is_status_relevant, raw)
          values (incoming.guid, incoming.url, incoming.source_id, incoming.source_name, incoming.source_type,
             incoming.source_category, incoming.title, incoming.summary, incoming.published_at, incoming.fetched_at,
             incoming.region, incoming.country, incoming.lat, incoming.lon, incoming.severity,
             incoming.category, incoming.confidence_score, true, incoming.raw)
          on conflict do nothing returning id into inserted_id;
          if inserted_id is not null then
            outcome := 'inserted';
            exit;
          end if;
        end loop;
      end if;
      outcome := coalesce(outcome, 'failed:23505');
    exception when data_exception or integrity_constraint_violation then
      -- Roll back this row only. Return the SQLSTATE, never its values or SQL error details.
      outcome := 'failed:' || sqlstate;
    end;
    counts := jsonb_set(counts, array[outcome], to_jsonb(coalesce((counts->>outcome)::integer, 0) + 1));
  end loop;
  return counts;
end;
$$;

revoke all on function public.stratops_write_status_feed(jsonb) from public, anon, authenticated;
grant execute on function public.stratops_write_status_feed(jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
