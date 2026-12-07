-- Read-only ingestion diagnostics. No migration, cleanup or permissions changes.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '15s';

SELECT source_name, count(*) AS stored_reports,
       count(*) FILTER (WHERE fetched_at > now()-interval '24 hours') AS fetched_24h,
       count(*) FILTER (WHERE country IS NULL) AS missing_country,
       count(DISTINCT country) FILTER (WHERE country IS NOT NULL) AS mapped_countries,
       max(fetched_at) AS latest_successful_fetch,
       max(published_at) AS latest_publication
FROM public.status_feed_items
GROUP BY source_name
ORDER BY stored_reports DESC;

SELECT country, category, count(*) AS recent_reports,
       max(fetched_at) AS latest_successful_fetch
FROM public.status_feed_items
WHERE is_status_relevant = true
  AND fetched_at > now()-interval '24 hours'
GROUP BY country, category
ORDER BY country NULLS LAST, category;

-- Publication time is not a proxy for the current validity of an official bulletin.
SELECT source_name, country, published_at, fetched_at,
       raw->'status_signal'->>'kind' AS signal_kind,
       raw->'status_signal'->>'effective_until' AS bulletin_valid_until
FROM public.status_feed_items
WHERE is_status_relevant = true
  AND raw->'status_signal'->>'kind' = 'aviation_advisory'
ORDER BY fetched_at DESC
LIMIT 100;
ROLLBACK;
