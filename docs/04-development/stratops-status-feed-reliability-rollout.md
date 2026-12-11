# Status feed reliability rollout

The existing GUID unique constraint and partial URL unique index remain in place. The worker submits batches of at most 250 rows to a service-role-only function. The function locks the candidate rows, resolves GUID and URL together, preserves stored identifiers and leaves conflicting identities for review. A row-level data or integrity error is counted by SQLSTATE. A transport failure is counted as unconfirmed because the database may have committed before the response was lost.

## Before release

1. On an isolated PostgreSQL instance, install the existing `supabase-status-feed-items.sql` schema if the fixture table is absent. Supply the usual `anon`, `authenticated` and `service_role` roles and the service role's existing table privileges in the fixture.
2. Run `supabase-status-feed-identity-migration.sql` twice with stop-on-error enabled. Run `supabase-status-feed-identity-regression.sql`. Its synthetic writes roll back.
3. In isolated session A, run `BEGIN; SELECT public.stratops_write_status_feed('[]'::jsonb);` and leave the transaction open. In session B, run the same SELECT. Expect SQLSTATE `55P03`. Roll back session A and retry the SELECT in session B. Expect `{}`. This checks the cross-session writer guard without inserting data.
4. Run the focused Node tests and the production build. Confirm the browser can show empty, partial and unavailable feeds independently of aircraft and naval toggles. Validate the 72-hour view with non-sensitive fixtures. Resolve the current marketing artifact verification errors before any combined release.

## Approved production sequence

1. Review the isolated PostgreSQL results and the exact source and artifact set. Run this read-only preflight in Supabase SQL Editor. Expect one valid, ready index for GUID and one for URL. Verify the URL index definition retains its non-null predicate.

   ```sql
   select indexrelid::regclass as index_name, indisvalid, indisready,
          pg_get_indexdef(indexrelid) as definition
   from pg_index
   where indrelid = 'public.status_feed_items'::regclass
     and indisunique;

   select
     has_table_privilege('service_role', 'public.status_feed_items', 'SELECT')
       and has_table_privilege('service_role', 'public.status_feed_items', 'INSERT')
       and has_table_privilege('service_role', 'public.status_feed_items', 'UPDATE')
       as service_role_can_write;
   ```

2. Run only `supabase-status-feed-identity-migration.sql` in the production SQL Editor. Stop on error. After the schema cache refresh, verify the function is callable only by the application service role among the three API roles.

   ```sql
   select role_name,
          has_function_privilege(role_name, 'public.stratops_write_status_feed(jsonb)', 'EXECUTE') as can_execute
   from unnest(array['anon','authenticated','service_role']) as roles(role_name);
   ```

   Expected values are false, false and true in that order.

3. Release the reviewed backend revision using the protected release process. Restart only `warzone-worker` for the writer and `warzone-api` for the response-state change. Use the existing operational app release for the rebuilt frontend. The marketing website has no runtime dependency on these reliability changes. Keep maintenance, retirement and deletion flags in their existing disabled state.
4. Observe at least two existing status-feed intervals. Verify the previous duplicate-URL error stops and inspect inserted, updated, rejected, skipped, failed and unconfirmed counts. A missing-function error indicates the RPC or schema cache needs checking. A permission or database error is a stop condition. Check that a zero-result regional read shows no scored activity and that an unavailable API displays unavailable data.
5. If rollback is needed, use the protected rollback for the deployed backend revision and restore the prior app artifacts. The database function can remain installed and unused by the previous worker. Rolling back the worker also restores the previous writer behavior. Preserve the evidence from the failed rollout.

## Diagnostics

- In the local browser console, run `window.__getStratOpsApplicationHealth()` for aggregate region, status, aircraft and naval availability. Existing performance diagnostics still report rendering and cache metrics.
- The worker's existing HTTP server serves `/diagnostics/health` on direct loopback requests if `STRATOPS_LOCAL_HEALTH_DIAGNOSTICS=true` is configured through an approved worker environment update. Use `Invoke-RestMethod http://127.0.0.1:3000/diagnostics/health` locally on the host, substituting the current worker port if different. The summary includes a status-writer DB reachability observation, provider counts, last successful and failed cycle times, write counts and current background-job activity.
- Status-cycle logging emits aggregate transitions and SQLSTATEs. No PM2 configuration changed. Eleven days of reported uptime and zero unstable restarts establish current stability only over the observed period. The historical restart cause, empty PM2 log files and process-wide log rotation still require separate operator evidence.
