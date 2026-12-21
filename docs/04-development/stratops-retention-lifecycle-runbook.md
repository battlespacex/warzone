# StratOps retention lifecycle

The old seven-day job deleted `events` and `raw_items` independently. Commit `3cc195f` replaced those direct deletes with dependency-aware RPCs. The production catalog still has no source-link foreign keys or parent triggers. It also lacks the atomic source-link RPC. The installed event maintenance function currently holds all linked events. The existing maintenance controls were all disabled, and `pg_cron` was absent. The worker already invokes conflict maintenance after the conflict cycle and working-history maintenance from the general cycle.

A limited second sample checked 180 source links against events, raw evidence, operational reports and snapshots. All 180 lacked an event and raw parent and none matched report or snapshot identifiers or source URLs. This is a sample, with no inference about every legacy row or references in external archives. Code inspection found link insertion and operational backfill. Published reports use retained event IDs, attribution fields, snapshots and object manifests. The cleanup therefore protects direct link, event and evidence identifiers and matching source URLs, retains links with surviving raw evidence or incomplete identifiers, and leaves storage objects and satellite rows in place. Review separately managed archives before approving a batch.

The [lifecycle migration](supabase-retention-lifecycle.sql) adds forward-enforced, non-cascading foreign keys as `NOT VALID`. PostgreSQL checks new references without scanning or removing legacy rows. The new event maintenance retires eligible events and their links in one transaction, and retains raw evidence, satellite dependencies, high-fanout events and report dependencies. The conflict-feed maintenance retains the existing latest 300 dated Intel Wire entries, undated items, live event references and report references. The operational 72-hour read policy remains intact. [PostgreSQL ALTER TABLE](https://www.postgresql.org/docs/17/sql-altertable.html)

## Install with cleanup paused

Run the SQL as the database operator through the existing SQL Editor or a configured direct PostgreSQL session. Installation changes database functions and constraints, and requires explicit approval. The lifecycle migration aborts if any affected control is enabled. It does not validate the legacy foreign keys.

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '4s';
SELECT name, enabled, cursor_id, reviewed_at, backup_reference IS NOT NULL AS has_backup
FROM stratops_maintenance.controls ORDER BY name;
SELECT to_regprocedure('public.stratops_link_event_sources(jsonb)') IS NOT NULL AS atomic_link_rpc_installed,
       to_regprocedure('public.maintain_conflict_intelligence_72h()') IS NOT NULL AS worker_rpc_installed,
       EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron') AS cron_present;
SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='event_sources';
ROLLBACK;
```

1. Verify the restore point and the existing indexes for the source link primary key, event ID and raw item ID. If there is an existing cron job for conflict retention, reconcile it with the worker before enabling either maintenance path.
2. If the atomic source-link RPC is absent and all maintenance controls are paused, apply [the existing source-link migration](supabase-db-sources-migration.sql). It installs atomic deduplication. Proceed directly to the lifecycle migration, which replaces the old orphan RPC and removes its service-role grant. Keep all controls off throughout.
3. Apply [supabase-retention-lifecycle.sql](supabase-retention-lifecycle.sql). Preserve the existing foundation and 72-hour migration. Those older files would replace the new routine if reapplied afterward.
4. Verify the two forward-only constraints and the disabled controls. The routines reuse the existing worker RPC and require no worker setting, new scheduled job or restart.

```sql
SELECT conname, convalidated, pg_get_constraintdef(oid) AS definition
FROM pg_constraint WHERE conrelid='public.event_sources'::regclass
AND conname IN ('stratops_source_event_fk','stratops_source_raw_fk')
ORDER BY conname;
SELECT name,enabled FROM stratops_maintenance.controls ORDER BY name;
```

## Preview one window

Run as the operator. The preview neither deletes records nor advances a cursor. `eligible` counts the rows meeting the SQL criteria in that window. When reviewing further windows, pass the returned `next_after` UUID explicitly until it is null. Avoid repeatedly scanning the whole table. With production controls paused, first test with a batch of 5 if report documents are large.

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '4s';
SELECT stratops_maintenance.preview_retention('source_orphans',cursor_id,25)
FROM stratops_maintenance.controls WHERE name='source_orphans';
SELECT stratops_maintenance.preview_retention('conflict_feed',cursor_id,25)
FROM stratops_maintenance.controls WHERE name='conflict_feed';
SELECT stratops_maintenance.preview_retention_events(true,cursor_id,25)
FROM stratops_maintenance.controls WHERE name='conflict';
ROLLBACK;
```

Export the reviewed eligible IDs and rows privately from the same cursor window, along with any external archive dependency review, before approving removal. For example, use this read-only export query and save the result through your existing operator workflow.

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '4s';
SELECT s.*
FROM stratops_maintenance.controls c
CROSS JOIN LATERAL stratops_maintenance.retention_window('source_orphans',c.cursor_id,25) w
JOIN public.event_sources s ON s.id=w.id
WHERE c.name='source_orphans' AND w.disposition='eligible'
ORDER BY s.id;
ROLLBACK;
```

## One explicitly approved orphan batch

The orphan window is operator-only. It rechecks the candidates while holding short transaction locks and skips rather than queues behind active writers. Supply exactly the exported and approved UUIDs from the matching cursor window. If eligibility changed, the function skips deletion and leaves the cursor in place. Use a verified restore reference. This transaction keeps the switch off when it commits and rolls back both the switch change and deletion if interrupted before commit. Examine the returned count before repeating any batch. With a high legacy backlog, begin with occasional small batches and evaluate database load.

```sql
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '4s';
UPDATE stratops_maintenance.controls
SET enabled=true,backup_reference='REPLACE_WITH_VERIFIED_RESTORE_REFERENCE',reviewed_at=now()
WHERE name='source_orphans' AND NOT enabled;
SELECT stratops_maintenance.retire_window('source_orphans',25,ARRAY['REPLACE_WITH_APPROVED_UUID']::uuid[]);
UPDATE stratops_maintenance.controls SET enabled=false WHERE name='source_orphans';
COMMIT;
```

Use a comma-separated entry for each approved UUID. For a window containing no eligible rows, pass `ARRAY[]::uuid[]` to advance the cursor without deleting anything.

## Resume only approved conflict maintenance

After preview, backup and dependency approval, enable one control at a time. Start with `conflict_feed`. Verify the next existing worker conflict cycles before considering the separate `conflict` event control. Leave `working_history` disabled until the broader raw-history cleanup receives its own review. Do not enable a second scheduler.

```sql
UPDATE stratops_maintenance.controls
SET enabled=true,backup_reference='REPLACE_WITH_VERIFIED_RESTORE_REFERENCE',reviewed_at=now()
WHERE name='conflict_feed' AND NOT enabled;
-- Only after the separate event/link review:
-- UPDATE stratops_maintenance.controls
-- SET enabled=true,backup_reference='REPLACE_WITH_VERIFIED_RESTORE_REFERENCE',reviewed_at=now()
-- WHERE name='conflict' AND NOT enabled;
```

The worker reports `conflict_feed` and `events` results, including rows checked, removed, held or skipped. Automatic conflict-feed cleanup scans at most 25 UUIDs per invocation. Event cleanup handles at most 25 eligible-age events and at most 10 links per event; high-fanout and satellite-linked events stay held. Compare consecutive cycle durations and deletion counts against write activity on the existing instance. A cursor advances past examined rows, and a subsequent pass revisits held or skipped rows. File usage can remain flat after cleanup because PostgreSQL may retain storage for reuse.

Pause without removing the foreign keys:

```sql
UPDATE stratops_maintenance.controls SET enabled=false
WHERE name IN ('source_orphans','conflict_feed','conflict','working_history');
```

If a batch must be restored, pause maintenance first. Restore original parent records before their links when using the forward FK protections. Restoring a legacy orphan whose parents are still missing requires a separate archive decision rather than temporarily weakening the constraints. Do not validate the constraints against remaining legacy data or run a blocking table rewrite during this release.
