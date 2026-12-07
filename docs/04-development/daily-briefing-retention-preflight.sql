-- Read-only. Inspect before any production rollout. No files or event/source rows are changed.
BEGIN READ ONLY;
SELECT report_type,status,count(*) AS reports FROM public.operational_reports GROUP BY report_type,status ORDER BY 1,2;
SELECT id,report_key,period_start,period_end,status,expires_at,pdf_storage_key,
       period_end + interval '30 days' AS proposed_expiry
FROM public.operational_reports
WHERE report_type='daily' AND scope_key='global' AND status='available'
  AND period_start >= (date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '30 days'
ORDER BY period_start DESC;
SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='operational_reports';
SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint
WHERE confrelid='public.operational_reports'::regclass OR conrelid='public.operational_reports'::regclass;
COMMIT;
