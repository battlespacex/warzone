# Historical event viewing — assessment only

No implementation or retention change. The current active window remains 72 hours.

| Period | Feasibility |
| --- | --- |
| 24h / 48h | Can become narrower views within the existing active dataset, without expanding storage. Require approved UI/filter semantics. |
| 72h | Existing active view. |
| 7d | Needs a separate historical API/query contract; current live route clamps requests to 72h. |
| 14d / 30d | Same separation plus explicit availability/retirement review; not guaranteed by currently stored records. |

The earlier December 5 read-only inventory found 18/26/42 non-signal rows at 24h/48h/72h, 92 at 7d, 188 at 14d and 192 at 30d after general telemetry exclusion but before all map/ownership eligibility filters. These are prior inventory samples, not promises of historical coverage or newly measured browser counts.

An eventual historical mode must be separate from current threat totals, escalation, sirens, active status classification, live tracking and active-event refresh caches. It should label original occurrence/publication basis, show expired incidents as historical, retain precision/confidence/provenance and paginate bounded responses. A larger query parameter alone does not bypass ownership expiry or restore physically retired evidence.

No new archive table, storage extension, retention change or paid dependency is authorized here. First inspect the existing report/dependency protection and safe retirement policy. Historical access should initially report only what remains available. Increasing retention or preserving additional imagery requires separate storage/usage approval. Benchmark payload size, normalization, clustering and heap before choosing limits; do not change existing active-map defaults to make history appear.
