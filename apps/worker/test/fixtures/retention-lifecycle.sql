-- Run only in an isolated fixture database after applying the lifecycle SQL.
-- The fixture loader seeds legacy links 001 through 004 before installation.
BEGIN;
DO $$
DECLARE result jsonb;
BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM stratops_maintenance.controls WHERE enabled);
 ASSERT (SELECT count(*) FROM public.event_sources)=4, 'Installation changed legacy rows';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.event_sources'::regclass
  AND conname IN ('stratops_source_event_fk','stratops_source_raw_fk') AND convalidated);
 ASSERT NOT has_function_privilege('anon','public.maintain_conflict_intelligence_72h()','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','stratops_maintenance.retire_window(text,integer,uuid[])','EXECUTE');
 BEGIN
  INSERT INTO public.event_sources(id,event_id,raw_item_id,created_at)
   VALUES(gen_random_uuid(),gen_random_uuid(),'00000000-0000-0000-0000-000000000021',now());
  RAISE EXCEPTION 'A new link admitted a missing event';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 BEGIN
  DELETE FROM public.raw_items WHERE id='00000000-0000-0000-0000-000000000021';
  RAISE EXCEPTION 'Raw deletion orphaned a link';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 result:=stratops_maintenance.preview_retention('source_orphans',NULL,100);
 ASSERT (result->>'scanned')::int=4 AND (result->>'eligible')::int=1, 'Orphan preview mismatch';
 ASSERT (result->'counts'->>'report_reference')::int=1;
 ASSERT (result->'counts'->>'raw_evidence_exists')::int=1;
 ASSERT (result->'counts'->>'incomplete_reference')::int=1;
 ASSERT (stratops_maintenance.retire_window('source_orphans')->>'enabled')::boolean=false;

 INSERT INTO public.events(id,occurred_at,report_type,source_url) VALUES
  ('00000000-0000-0000-0000-000000000011',now()-interval '4 days','conflict','https://example.test/event'),
  ('00000000-0000-0000-0000-000000000012',now()-interval '4 days','conflict','https://example.test/pinned'),
  ('00000000-0000-0000-0000-000000000013',now()-interval '4 days','conflict','https://example.test/satellite'),
  ('00000000-0000-0000-0000-000000000014',now()-interval '1 day','conflict','https://example.test/new');
 INSERT INTO public.event_sources(id,event_id,raw_item_id,created_at) VALUES
  ('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000011',
   '00000000-0000-0000-0000-000000000021',now()-interval '4 days'),
  ('00000000-0000-0000-0000-000000000032','00000000-0000-0000-0000-000000000012',
   '00000000-0000-0000-0000-000000000021',now()-interval '4 days');
 INSERT INTO public.operational_report_snapshots(snapshot_id,payload) VALUES
  (gen_random_uuid(),'{"link":"00000000-0000-0000-0000-000000000032"}');
 INSERT INTO public.event_satellite_observations(id,event_id,storage_key) VALUES
  (gen_random_uuid(),'00000000-0000-0000-0000-000000000013','fixture-storage-key');
 BEGIN
  DELETE FROM public.events WHERE id='00000000-0000-0000-0000-000000000011';
  RAISE EXCEPTION 'Direct event delete stranded a link';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;

 INSERT INTO public.conflict_feed_items(id,url,published_at) VALUES
  ('00000000-0000-0000-0000-000000000041','https://example.test/old',now()-interval '6 days'),
  ('00000000-0000-0000-0000-000000000042','https://example.test/pinned',now()-interval '6 days'),
  ('00000000-0000-0000-0000-000000000043','https://example.test/archive',now()-interval '6 days'),
  ('00000000-0000-0000-0000-000000000044','https://example.test/undated',NULL),
  ('00000000-0000-0000-0000-000000000045','https://example.test/wire',now()-interval '4 days');
 INSERT INTO public.operational_reports(id,status,payload)
  VALUES(gen_random_uuid(),'available','{"url":"https://example.test/archive"}');
 INSERT INTO public.conflict_feed_items(id,url,published_at)
  SELECT gen_random_uuid(),'https://example.test/head/'||n,now()-interval '1 day'
  FROM generate_series(1,299) n;
 result:=stratops_maintenance.preview_retention('conflict_feed',NULL,5);
 ASSERT (result->>'eligible')::int=1 AND (result->'counts'->>'wire_head')::int=1;
 ASSERT (result->'counts'->>'event_reference')::int=1 AND (result->'counts'->>'report_reference')::int=1;
 ASSERT (result->'counts'->>'incomplete_reference')::int=1;
 result:=stratops_maintenance.preview_retention_events(true);
 ASSERT (result->>'eligible')::int=1 AND (result->'counts'->>'report_reference')::int=1;
 ASSERT (result->'counts'->>'satellite_reference')::int=1;

 UPDATE stratops_maintenance.controls SET enabled=true,backup_reference='local fixture',reviewed_at=now()
 WHERE name IN ('conflict','conflict_feed','source_orphans');
 INSERT INTO public.operational_reports(id,status) VALUES(gen_random_uuid(),'generating');
 result:=public.maintain_conflict_intelligence_72h();
 ASSERT (result->>'expired_reports')::int=0 AND (result->'events'->>'enabled')::boolean=false;
 DELETE FROM public.operational_reports WHERE status='generating';
 result:=public.maintain_conflict_intelligence_72h();
 ASSERT (result->>'expired_reports')::int=1 AND (result->'events'->>'links_deleted')::int=1;
 ASSERT (result->>'expired_events')::int=1;
 ASSERT (SELECT count(*) FROM public.raw_items)=1, 'Raw evidence changed';
 ASSERT (SELECT count(*) FROM public.events)=3, 'Protected event changed';
 ASSERT (SELECT count(*) FROM public.event_satellite_observations)=1, 'Satellite evidence changed';
 ASSERT stratops_maintenance.retire_window('source_orphans',4)->>'reason'='approved_orphan_ids_required';
 ASSERT stratops_maintenance.retire_window('source_orphans',4,ARRAY[]::uuid[])->>'reason'='approved_orphan_window_changed';
 ASSERT (stratops_maintenance.retire_window('source_orphans',4,
  ARRAY['00000000-0000-0000-0000-000000000001']::uuid[])->>'deleted')::int=1;
 ASSERT (SELECT count(*) FROM public.event_sources)=4, 'Protected links changed';
 ASSERT (stratops_maintenance.retire_window('source_orphans',1,ARRAY[]::uuid[])->>'deleted')::int=0,
  'Cursor replay deleted a protected row';
END $$;
ROLLBACK;
