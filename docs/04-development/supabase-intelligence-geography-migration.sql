begin;

-- Absence of a point is a supported representation of an otherwise valid event.
alter table public.events alter column lat drop not null;
alter table public.events alter column lon drop not null;

create index if not exists stratops_events_unmapped_occurred_idx
    on public.events (occurred_at desc, id)
    where (lat is null and lon is null) or metadata->'normalization'->>'retained_in_feed' = 'true';

create index if not exists stratops_conflict_geo_review_idx
    on public.conflict_feed_items (published_at, id) where is_conflict_relevant and (lat is null or lon is null);

create index if not exists stratops_raw_geo_review_idx
    on public.raw_items (published_at, id)
    where parser in ('rss', 'telegram', 'x-search', 'reddit', 'main') and
        (raw_payload->'stratops_location'->'normalization'->>'map_eligible' = 'false'
         or raw_payload->'metadata'->'normalization'->>'map_eligible' = 'false');

create or replace function public.stratops_mark_intelligence_geo_review(p_ids uuid[], p_version text)
returns void language sql set search_path = pg_catalog, public as $$
    update public.raw_items
    set raw_payload = jsonb_set(raw_payload, '{_geography_version}', to_jsonb(p_version), true)
    where cardinality(p_ids) between 1 and 24
      and p_version ~ '^[a-f0-9]{16}$'
      and id = any(p_ids)
      and parser in ('rss', 'telegram', 'x-search', 'reddit', 'main')
      and (raw_payload #>> '{stratops_location,normalization,map_eligible}' = 'false'
           or raw_payload #>> '{metadata,normalization,map_eligible}' = 'false');
$$;

revoke all on function public.stratops_mark_intelligence_geo_review(uuid[], text) from public, anon, authenticated;
grant execute on function public.stratops_mark_intelligence_geo_review(uuid[], text) to service_role;

commit;
