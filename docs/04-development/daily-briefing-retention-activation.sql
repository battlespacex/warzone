-- OPTIONAL MANUAL ONLY. First run preflight; verify actual PDF objects still exist.
-- Do not resurrect status=expired, missing PDFs, legacy scopes/types or incomplete windows.
-- Set policy.days to 14 when activating the approved fallback (and match worker configuration).
BEGIN;
SET LOCAL lock_timeout='3s';
WITH policy AS (SELECT 30 AS days)
UPDATE public.operational_reports r
SET expires_at=r.period_end + make_interval(days=>policy.days),updated_at=now()
FROM policy
WHERE r.report_type='daily' AND r.scope_key='global' AND r.status='available'
  AND r.period_start >= (date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - make_interval(days=>policy.days)
  AND r.period_end <= (date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
  AND r.period_end-r.period_start=interval '24 hours'
  AND r.pdf_storage_key ~ '^reports/daily/global/[0-9]{4}-[0-9]{2}-[0-9]{2}/report[.]pdf$'
  AND r.expires_at IS DISTINCT FROM r.period_end + make_interval(days=>policy.days)
RETURNING r.id,r.report_key,r.expires_at;
COMMIT;
-- To undo this optional expiry alignment, restore each OLD expires_at from the preflight export.
-- Do not run a blanket expiry reset or delete any report/event/source records.
