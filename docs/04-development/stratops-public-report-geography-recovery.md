# Public-report geographic correction

The two Jeddah rows found in production have IDs `5e49634e-5235-4006-8d05-af76f469a5b0` and `d47eda8c-1051-4778-aee5-71fbe52ff70f`. Both are stored as `siren_alert` events with an `OREF|iwr:` dedupe prefix, country code `IL`, 95 confidence, and no geography provenance. Both stored points exactly equal the siren poller's former default centroid. The corresponding `active_alerts` entries attribute the messages to IsraelWarRoom (Telegram) and were already cleared when inspected.

The Telegram handler sent a sentence fragment to the official siren map writer. A failed city lookup assigned the default point, and the direct insert bypassed the normal conflict writer. The public map serializer previously accepted a finite point unless an existing precision or provenance field disqualified it. The updated worker retains those incoming Telegram reports as Intel Wire context using their original message timestamps. The updated API suppresses legacy points and confidence even before any historical correction. The local Natural Earth country boundaries detect coordinate contradictions without creating points or resolving current borders.

## Read-only preview

Use a private production SQL session. Inspect a bounded recent slice and review the exact IDs before deciding which records require a stored correction. Save the selected rows privately for rollback. The preview includes records already quarantined so reviewers can verify the result.

```sql
begin read only;
set local statement_timeout = '5s';
select id, occurred_at, source_name, source_url, country_code, location_label,
       confidence, metadata->>'geography_status' as geography_status
from public.events
where occurred_at >= now() - interval '72 hours'
  and report_type = 'siren_alert'
  and dedupe_key like 'OREF|iwr:%'
order by occurred_at desc, id
limit 50;
rollback;
```

## Optional correction of the reviewed rows

Publish the corrected API and worker first. Run this transaction manually only after reviewing the saved preview. The production schema requires coordinates and confidence on events, so the update applies a quarantine flag instead of substituting another point or modifying database constraints. The API hides the stored point and confidence. Event IDs, times, dedupe keys, source associations, and dependent reports stay intact. The statement also corrects the false official attribution. The lack of a verified original Telegram message link makes a historical Intel Wire backfill a separate manual decision. Preserve the archived event until the original permalink and publication time are verified.

```sql
begin;
set local statement_timeout = '5s';
set local lock_timeout = '2s';
update public.events
set metadata = jsonb_set(coalesce(metadata, '{}'::jsonb),
                         '{geography_status}', '"unverified_alert"', true),
    location_label = null,
    country_code = null,
    source_name = 'IsraelWarRoom (Telegram)',
    source_url = null
where id in ('5e49634e-5235-4006-8d05-af76f469a5b0'::uuid,
             'd47eda8c-1051-4778-aee5-71fbe52ff70f'::uuid)
  and report_type = 'siren_alert'
  and dedupe_key like 'OREF|iwr:%'
  and (metadata->>'geography_status') is distinct from 'unverified_alert'
returning id, occurred_at, source_name, metadata->>'geography_status';
rollback;
```

The block rolls back by default. After confirming the returned IDs, repeat with `commit;` only if the change is approved. For rollback, restore the captured values for those IDs only. Keep the API validation in place. Expired or cleared alert history needs no state change.

## Release verification

Use the regular backend rollout for the worker and API and the frontend build and publication workflow for the cached-map and popup safeguards. Check that the two event detail responses have null coordinates, null confidence and `map_eligible: false`. Verify a valid official alert still renders at its existing catalog locality. Verify a new unverified Telegram alert appears only in Intel Wire with its original publication time. The live API endpoint could not be opened from this workstation, so these are post-publication checks.
