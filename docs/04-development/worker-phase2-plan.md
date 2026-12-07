# Worker Phase 2: proposed work only

Date: 2026-12-05. Nothing in this plan is implemented or authorized for production activation. Review Phase 1 measurements and regression results first. Existing unrelated local changes must remain intact.

## 1. Change-aware backlog processing

Inspect the existing conflict backlog selection and promotion checkpoints before adding state. Measure bounded cycles using synthetic duplicates, corrected publication dates, revised geographic evidence, corroboration changes and previously failed writes. Propose a content/version fingerprint covering every field that affects normalization, promotion, eligibility and provenance. Skip only records whose successful processing fingerprint matches; failures remain retryable. Changes to normalizer/reference versions invalidate the fingerprint. Use existing worker lifecycle and bounded batch facilities; no additional polling or worker.

Approval gate: demonstrate equal promoted events, unchanged original occurrence time, no starvation, bounded backlog age, and retries after transient errors/restarts. Any durable schema/index change requires a separate non-destructive SQL review; no retention change is implied.

## 2. Redundant database lookups

Count queries by job and candidate using a fake query adapter and a bounded production read-only trace only if authorized. Consolidate repeated per-record lookups within existing batches, including report protection and shared evidence checks. Keep authoritative database results scoped to a cycle, not an indefinite eligibility cache. Preserve failure-closed behavior, ownership predicates, RLS, report-protected evidence and original timestamp handling. Do not remove locks or introduce a stale read cache merely to reduce query count.

Approval gate: compare query counts and payloads for identical batches; test concurrent updates, failed reads, partial writes and retry behavior. Require zero new provider requests and no increase in ordinary database polling cadence.

## 3. Reliable, size-bounded PM2 logging

The repository ecosystem file launches API/worker through `cmd.exe /c npm start`. That alone does not prove why production logs are empty. First inspect the effective SYSTEM PM2 process tree, PM2_HOME, dump configuration, inherited stdout/stderr handles, `disable_logs`, `out_file`, `error_file`, `merge_logs` and environment-specific overrides. Do not print environment secrets or reset restart counters. Test a throwaway local child process with equivalent redirection before touching a live service.

Propose explicit protected worker stdout/stderr destinations and sanitized job-level start/finish/error records with duration, batch sizes and queue age. Bound file bytes and retained files, handle Windows rename/open-file behavior, and test log rotation under SYSTEM in isolation. Reuse an existing verified rotation mechanism if available; do not install a monitoring agent or new PM2 module automatically. Avoid synchronous per-message logging, repeated full PM2 snapshots or persistent profiling.

Approval gate: demonstrate messages actually reach the intended files, secrets are excluded, disk use is bounded, failures are observable and other PM2 services are untouched. Runtime log reconnection or configuration changes may require a separately authorized worker restart; none is authorized here.

## 4. Historical restart investigation

Preserve the reported 135,754 count as historical evidence. Six days of current uptime does not identify when those restarts happened. Correlate available Windows service/application events, PM2 daemon logs/dump history, deployment timestamps, exit codes, Node exceptions, memory terminations and parent-shell restarts. Missing historical logs may prevent attribution. Do not manufacture a cause or treat current uptime as proof of a resolved loop.

Use a bounded, local synthetic harness for suspected crash paths. Propose restart/backoff or launch changes only after reproducing a specific failure, without changing unrelated services or masking a permanent configuration error. Do not add automatic restarts to collect evidence.

## Production acceptance after separate approval

1. Record a comparable baseline using existing AWS metrics and short, bounded Windows process CPU/memory samples. Include worker, API and other server workloads; process CPU seconds are not total-server utilization.
2. Release only reviewed files with existing deployment safety checks. No automatic dependency-tree deletion, database change, new service or credit-mode change.
3. Observe matched workload periods: sustained total CPU at 15–20% or less, recovering credit balance, stable memory, normal service responsiveness, unchanged freshness and no growing backlog. Measure recovery beyond a short burst; credits recover gradually.
4. If any freshness, persistence, functionality or backlog regression appears, stop rollout expansion and use the existing reviewed release rollback procedure. Do not reset data or repeatedly restart services as a workaround.

Targets are acceptance criteria, not estimates guaranteed by synthetic benchmarks. This plan introduces no paid infrastructure or monitoring dependency.
