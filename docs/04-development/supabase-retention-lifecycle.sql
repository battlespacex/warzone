-- Manual installation. Existing rows and maintenance switches are untouched.
BEGIN;
SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM stratops_maintenance.controls
            WHERE name IN ('conflict','working_history','source_orphans','conflict_feed') AND enabled) THEN
  RAISE EXCEPTION 'Pause affected maintenance controls before installing retention changes';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.event_sources'::regclass
                AND conname='stratops_source_event_fk') THEN
  ALTER TABLE public.event_sources ADD CONSTRAINT stratops_source_event_fk
   FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE NO ACTION NOT VALID;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.event_sources'::regclass
                AND conname='stratops_source_raw_fk') THEN
  ALTER TABLE public.event_sources ADD CONSTRAINT stratops_source_raw_fk
   FOREIGN KEY (raw_item_id) REFERENCES public.raw_items(id) ON DELETE NO ACTION NOT VALID;
 END IF;
END $$;

INSERT INTO stratops_maintenance.controls(name) VALUES ('conflict_feed') ON CONFLICT DO NOTHING;

-- Read each report document once per window. Keep both original artifacts and
-- snapshots as holds, including manifests and URLs carried in their payloads.
CREATE OR REPLACE FUNCTION stratops_maintenance.retention_window(
 p_kind text, p_after uuid, p_limit integer, p_as_of timestamptz DEFAULT now()
)
RETURNS TABLE(id uuid, disposition text)
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE scan_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
BEGIN
 IF p_kind NOT IN ('source_orphans', 'conflict_feed') OR p_kind IS NULL THEN
  RAISE EXCEPTION 'Unknown retention window';
 END IF;
 IF p_kind='source_orphans' THEN
  RETURN QUERY
  WITH batch AS MATERIALIZED (
   SELECT s.id,s.event_id,s.raw_item_id,s.created_at,s.source_url
   FROM public.event_sources s
   WHERE s.id>=COALESCE(p_after,'00000000-0000-0000-0000-000000000000'::uuid)
     AND s.id IS DISTINCT FROM p_after
   ORDER BY s.id LIMIT scan_limit
  ), docs AS MATERIALIZED (
   SELECT to_jsonb(r)::text doc FROM public.operational_reports r
   UNION ALL SELECT to_jsonb(s)::text FROM public.operational_report_snapshots s
  )
  SELECT b.id,CASE
   WHEN b.event_id IS NULL OR b.raw_item_id IS NULL OR b.created_at IS NULL THEN 'incomplete_reference'
   WHEN b.created_at>=p_as_of-interval '7 days' THEN 'recent'
   WHEN EXISTS(SELECT 1 FROM public.events e WHERE e.id=b.event_id) THEN 'event_exists'
   WHEN EXISTS(SELECT 1 FROM public.raw_items r WHERE r.id=b.raw_item_id) THEN 'raw_evidence_exists'
   WHEN EXISTS(SELECT 1 FROM docs d WHERE
        strpos(d.doc,b.id::text)>0 OR strpos(d.doc,b.event_id::text)>0 OR strpos(d.doc,b.raw_item_id::text)>0
        OR (NULLIF(btrim(b.source_url),'') IS NOT NULL AND
            strpos(d.doc,trim(both '"' from to_jsonb(b.source_url)::text))>0)) THEN 'report_reference'
   ELSE 'eligible' END
  FROM batch b ORDER BY b.id;
 ELSE
  RETURN QUERY
  WITH batch AS MATERIALIZED (
   SELECT f.id,f.published_at,f.url FROM public.conflict_feed_items f
   WHERE f.id>=COALESCE(p_after,'00000000-0000-0000-0000-000000000000'::uuid)
     AND f.id IS DISTINCT FROM p_after
   ORDER BY f.id LIMIT scan_limit
  ), wire_head AS MATERIALIZED (
   SELECT f.id FROM public.conflict_feed_items f WHERE f.published_at IS NOT NULL
   ORDER BY f.published_at DESC,f.id DESC LIMIT 300
  ), docs AS MATERIALIZED (
   SELECT to_jsonb(r)::text doc FROM public.operational_reports r
   UNION ALL SELECT to_jsonb(s)::text FROM public.operational_report_snapshots s
  )
  SELECT b.id,CASE
   WHEN b.published_at IS NULL OR NULLIF(btrim(b.url),'') IS NULL THEN 'incomplete_reference'
   WHEN b.published_at>p_as_of-interval '72 hours' THEN 'within_72_hours'
   WHEN EXISTS(SELECT 1 FROM wire_head w WHERE w.id=b.id) THEN 'wire_head'
   WHEN b.url IN (SELECT e.source_url FROM public.events e WHERE e.source_url IS NOT NULL) THEN 'event_reference'
   WHEN EXISTS(SELECT 1 FROM docs d WHERE strpos(d.doc,b.id::text)>0
         OR strpos(d.doc,trim(both '"' from to_jsonb(b.url)::text))>0) THEN 'report_reference'
   ELSE 'eligible' END
  FROM batch b ORDER BY b.id;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION stratops_maintenance.preview_retention(
 p_kind text, p_after uuid DEFAULT NULL, p_limit integer DEFAULT 50
)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH batch AS MATERIALIZED (
  SELECT * FROM stratops_maintenance.retention_window(p_kind,p_after,p_limit)
 ), counts AS (
  SELECT disposition,count(*) AS total FROM batch GROUP BY disposition
 )
 SELECT jsonb_build_object(
  'kind',p_kind,'scanned',(SELECT count(*) FROM batch),
  'eligible',(SELECT count(*) FROM batch WHERE disposition='eligible'),
  'next_after',(SELECT id FROM batch ORDER BY id DESC LIMIT 1),
  'counts',COALESCE((SELECT jsonb_object_agg(disposition,total) FROM counts),'{}'::jsonb)
 )
$$;

CREATE OR REPLACE FUNCTION stratops_maintenance.retire_window(
 p_kind text, p_limit integer DEFAULT 50, p_approved_ids uuid[] DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET lock_timeout='1s' AS $$
DECLARE
 state stratops_maintenance.controls%ROWTYPE;
 remove_ids uuid[];
 last_id uuid;
 scanned integer;
 deleted integer;
BEGIN
 IF p_kind NOT IN ('source_orphans','conflict_feed') OR p_kind IS NULL THEN
  RAISE EXCEPTION 'Unknown retention window';
 END IF;
 IF NOT pg_try_advisory_xact_lock(190087,72) THEN
  RETURN jsonb_build_object('enabled',false,'reason','maintenance_busy');
 END IF;
 SELECT * INTO state FROM stratops_maintenance.controls WHERE name=p_kind FOR UPDATE SKIP LOCKED;
 IF NOT FOUND OR NOT state.enabled OR NULLIF(btrim(state.backup_reference),'') IS NULL OR state.reviewed_at IS NULL THEN
  RETURN jsonb_build_object('enabled',false,'reason','backup_and_dependency_review_required');
 END IF;
 IF p_kind='source_orphans' AND p_approved_ids IS NULL THEN
  RETURN jsonb_build_object('enabled',false,'reason','approved_orphan_ids_required');
 END IF;
 BEGIN
  -- Hold publication stable for this short transaction. Never queue behind writers.
  LOCK TABLE public.operational_reports,public.operational_report_snapshots IN SHARE MODE NOWAIT;
  IF p_kind='source_orphans' THEN
   LOCK TABLE public.events,public.raw_items,public.event_sources IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  ELSE
   LOCK TABLE public.events,public.conflict_feed_items IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  END IF;
 EXCEPTION WHEN lock_not_available THEN
  RETURN jsonb_build_object('enabled',false,'reason','writers_active');
 END;
 IF EXISTS (SELECT 1 FROM public.operational_reports WHERE status='generating') THEN
  RETURN jsonb_build_object('enabled',false,'reason','report_generation_in_progress');
 END IF;

 SELECT count(*),(array_agg(w.id ORDER BY w.id DESC))[1],
        COALESCE(array_agg(w.id) FILTER(WHERE w.disposition='eligible'),ARRAY[]::uuid[])
 INTO scanned,last_id,remove_ids
 FROM stratops_maintenance.retention_window(p_kind,state.cursor_id,p_limit) w;
 IF p_kind='source_orphans' AND NOT (remove_ids <@ p_approved_ids AND p_approved_ids <@ remove_ids) THEN
  RETURN jsonb_build_object('enabled',false,'reason','approved_orphan_window_changed','checked',scanned);
 END IF;

 IF p_kind='source_orphans' THEN
  DELETE FROM public.event_sources WHERE id=ANY(remove_ids);
 ELSE
  DELETE FROM public.conflict_feed_items WHERE id=ANY(remove_ids);
 END IF;
 GET DIAGNOSTICS deleted=ROW_COUNT;
 UPDATE stratops_maintenance.controls SET cursor_id=last_id WHERE name=p_kind;
 RETURN jsonb_build_object('enabled',true,'checked',scanned,'deleted',deleted,'next_after',last_id);
END $$;

-- Retire an expired event and its unpinned links atomically. Leave raw evidence,
-- satellite observations and all externally published artifacts in place.
CREATE OR REPLACE FUNCTION stratops_maintenance.event_retirement_hold(
 p_event uuid,p_url text,p_docs text[]
) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 WITH links AS MATERIALIZED (
  SELECT id,raw_item_id,source_url FROM public.event_sources
  WHERE event_id=p_event LIMIT 11
 )
 SELECT CASE
 WHEN EXISTS(SELECT 1 FROM public.event_satellite_observations o WHERE o.event_id=p_event) THEN 'satellite_reference'
 WHEN (SELECT count(*) FROM links)>10 THEN 'high_fanout'
 WHEN EXISTS(SELECT 1 FROM links WHERE raw_item_id IS NULL) THEN 'incomplete_reference'
 WHEN EXISTS(SELECT 1 FROM unnest(p_docs) d(doc) WHERE strpos(d.doc,p_event::text)>0
       OR (NULLIF(btrim(p_url),'') IS NOT NULL AND strpos(d.doc,trim(both '"' from to_jsonb(p_url)::text))>0))
   OR EXISTS(SELECT 1 FROM links s CROSS JOIN unnest(p_docs) d(doc)
       WHERE strpos(d.doc,s.id::text)>0 OR strpos(d.doc,s.raw_item_id::text)>0
        OR (NULLIF(btrim(s.source_url),'') IS NOT NULL AND
            strpos(d.doc,trim(both '"' from to_jsonb(s.source_url)::text))>0)) THEN 'report_reference'
 ELSE 'eligible' END
$$;

CREATE OR REPLACE FUNCTION stratops_maintenance.preview_retention_events(
 p_conflict boolean,p_after uuid DEFAULT NULL,p_limit integer DEFAULT 25
) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH events AS MATERIALIZED (
  SELECT e.id,e.source_url FROM public.events e
  WHERE e.id>=COALESCE(p_after,'00000000-0000-0000-0000-000000000000'::uuid)
   AND e.id IS DISTINCT FROM p_after AND public.stratops_conflict_owned(e)=p_conflict
   AND e.occurred_at<=now()-CASE WHEN p_conflict THEN interval '72 hours' ELSE interval '7 days' END
  ORDER BY e.id LIMIT LEAST(GREATEST(COALESCE(p_limit,25),1),25)
 ), docs AS MATERIALIZED (
  SELECT array_agg(doc) AS texts FROM (
   SELECT to_jsonb(r)::text doc FROM public.operational_reports r
   UNION ALL SELECT to_jsonb(s)::text FROM public.operational_report_snapshots s
  ) d
 ), batch AS MATERIALIZED (
  SELECT e.id,stratops_maintenance.event_retirement_hold(e.id,e.source_url,docs.texts) AS disposition
  FROM events e CROSS JOIN docs
 ), counts AS (SELECT disposition,count(*) n FROM batch GROUP BY disposition)
 SELECT jsonb_build_object('scanned',(SELECT count(*) FROM batch),
  'eligible',COALESCE((SELECT n FROM counts WHERE disposition='eligible'),0),
  'next_after',(SELECT id FROM batch ORDER BY id DESC LIMIT 1),
  'counts',COALESCE((SELECT jsonb_object_agg(disposition,n) FROM counts),'{}'::jsonb))
$$;

CREATE OR REPLACE FUNCTION stratops_maintenance.prune_event_batch(p_conflict boolean,p_limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='1s' AS $$
DECLARE
 key_name text := CASE WHEN p_conflict THEN 'conflict' ELSE 'working_history' END;
 state stratops_maintenance.controls%ROWTYPE;
 cutoff timestamptz := now()-CASE WHEN p_conflict THEN interval '72 hours' ELSE interval '7 days' END;
 scan_limit integer := LEAST(GREATEST(COALESCE(p_limit,25),1),25);
 doc_texts text[];
 e record;
 last_id uuid;
 checked integer := 0;
 removed integer := 0;
 held integer := 0;
 links integer := 0;
 removed_links integer;
BEGIN
 IF NOT pg_try_advisory_xact_lock(190087,72) THEN
  RETURN jsonb_build_object('enabled',false,'reason','maintenance_busy');
 END IF;
 SELECT * INTO state FROM stratops_maintenance.controls WHERE name=key_name FOR UPDATE SKIP LOCKED;
 IF NOT FOUND OR NOT state.enabled OR NULLIF(btrim(state.backup_reference),'') IS NULL OR state.reviewed_at IS NULL THEN
  RETURN jsonb_build_object('enabled',false,'reason','backup_and_dependency_review_required');
 END IF;
 BEGIN
  LOCK TABLE public.operational_reports,public.operational_report_snapshots IN SHARE MODE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN
  RETURN jsonb_build_object('enabled',false,'reason','writers_active');
 END;
 IF EXISTS (SELECT 1 FROM public.operational_reports WHERE status='generating') THEN
  RETURN jsonb_build_object('enabled',false,'reason','report_generation_in_progress');
 END IF;
 SELECT array_agg(d.doc) INTO doc_texts FROM (
  SELECT to_jsonb(r)::text doc FROM public.operational_reports r
  UNION ALL SELECT to_jsonb(s)::text FROM public.operational_report_snapshots s
 ) d;

 FOR e IN SELECT x.id,x.source_url FROM public.events x
  WHERE x.id>=COALESCE(state.cursor_id,'00000000-0000-0000-0000-000000000000'::uuid)
   AND x.id IS DISTINCT FROM state.cursor_id
   AND public.stratops_conflict_owned(x)=p_conflict AND x.occurred_at<=cutoff
  ORDER BY x.id LIMIT scan_limit FOR UPDATE SKIP LOCKED
 LOOP
  checked:=checked+1; last_id:=e.id;
  -- The event row lock and the FK serialize new links against retirement.
  -- Bound linking-table locks even when the event has many associations.
  PERFORM 1 FROM public.event_sources s WHERE s.event_id=e.id ORDER BY s.id LIMIT 11 FOR UPDATE;
  IF stratops_maintenance.event_retirement_hold(e.id,e.source_url,doc_texts)<>'eligible'
  THEN held:=held+1; CONTINUE; END IF;
  DELETE FROM public.event_sources WHERE event_id=e.id;
  GET DIAGNOSTICS removed_links=ROW_COUNT;
  links:=links+removed_links;
  DELETE FROM public.events WHERE id=e.id;
  removed:=removed+1;
 END LOOP;

 UPDATE stratops_maintenance.controls SET cursor_id=last_id WHERE name=key_name;
 RETURN jsonb_build_object('enabled',true,'checked',checked,'deleted',removed,
  'links_deleted',links,'held_for_dependencies',held,'next_after',last_id);
END $$;

-- Reuse the worker's existing conflict cycle and existing guarded event routine.
-- Legacy source pruning remains a manual owner operation only.
CREATE OR REPLACE FUNCTION public.maintain_conflict_intelligence_72h()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='1s' AS $$
DECLARE
 snapshot_at timestamptz := now();
 event_result jsonb;
 feed_result jsonb;
 retained_events bigint; retained_reports bigint; regions jsonb;
BEGIN
 event_result := stratops_maintenance.prune_event_batch(true,25);
 feed_result := stratops_maintenance.retire_window('conflict_feed',25);
 IF to_regprocedure('public.stratops_prune_retired_observations(integer)') IS NOT NULL THEN
  PERFORM public.stratops_prune_retired_observations(100);
 END IF;
 SELECT count(*) INTO retained_events FROM public.events e
  WHERE public.stratops_conflict_owned(e) AND occurred_at>snapshot_at-interval '72 hours' AND occurred_at<=snapshot_at;
 SELECT count(*) INTO retained_reports FROM public.conflict_feed_items
  WHERE published_at>snapshot_at-interval '72 hours' AND published_at<=snapshot_at;
 SELECT COALESCE(jsonb_object_agg(region,total),'{}'::jsonb) INTO regions FROM (
  SELECT COALESCE(NULLIF(metadata->'normalization'->>'event_region',''),NULLIF(country_code,''),'unassigned') region,count(*) total
  FROM public.events e WHERE public.stratops_conflict_owned(e)
   AND occurred_at>snapshot_at-interval '72 hours' AND occurred_at<=snapshot_at GROUP BY 1
 ) distribution;
 RETURN jsonb_build_object('events',event_result,'expired_events',event_result->'deleted',
  'conflict_feed',feed_result,'expired_reports',COALESCE((feed_result->>'deleted')::integer,0),
  'retained_events',retained_events,'retained_reports',retained_reports,'regions',regions);
END $$;

REVOKE ALL ON FUNCTION stratops_maintenance.retention_window(text,uuid,integer,timestamptz),
 stratops_maintenance.preview_retention(text,uuid,integer),stratops_maintenance.retire_window(text,integer,uuid[]),
 stratops_maintenance.prune_event_batch(boolean,integer),
 stratops_maintenance.event_retirement_hold(uuid,text,text[]),stratops_maintenance.preview_retention_events(boolean,uuid,integer)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.maintain_conflict_intelligence_72h() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.maintain_conflict_intelligence_72h() TO service_role;

-- Retire the old RPC entry point, which had different eligibility and batch limits.
CREATE OR REPLACE FUNCTION public.stratops_prune_source_orphans(p_limit integer DEFAULT 1000)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT stratops_maintenance.retire_window('source_orphans',p_limit)
$$;
REVOKE ALL ON FUNCTION public.stratops_prune_source_orphans(integer)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
