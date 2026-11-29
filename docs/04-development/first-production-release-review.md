# First complete StratOps release — candidate, awaiting approval

Date: 2026-11-29 (America/Toronto).

**Interrupted setup update:** the operator reports that the API environment replacement completed but the worker and runner installation are unfinished. Use the [one-file resumable recovery](ec2-interrupted-setup-recovery.md), not the original credential-preparation/setup block below. The recovery reuses staging `20261129T122931Z-961bfa38`, verifies original hashes/backups, retains the activation marker and runs preflight without publishing. Live recovery remains unverified until its EC2 execution succeeds.

The operator has verified SSO, S3/CloudFront permissions, SSM, SYSTEM GitHub/PM2 access, protected installation/hash/ACLs and the Node-based PM2 parsing/PID corrections. Those corrections are retained. The existing local worker production file contains a NOTAC key (presence checked without printing it). The free-beta allowance of 10,000 monthly credits, $0/month and no paid overdraft is operator-confirmed, not inferred from code or independently checked against billing.

**This environment still cannot reach AWS:** one read-only STS attempt failed at its configured proxy. It cannot install files/configure credentials/run live preflight on EC2. Those operations are not claimed complete. No production publishing, Git commit/push/pull, service restart, SQL, IAM/resource change or paid subscription was performed. The consolidated console setup below replaces repeated manual diagnostics.

## Changes ready for review

- Recognized optional NOTAM provider states (`unconfigured`, `unavailable`, `stale`) and HTTP availability/auth/quota errors produce structured warnings, separately from successful core health. Zero notices is not a failure. API `/health`, account/targets, source/runtime protections, PM2 identities/directories/environment, Git fast-forward/commit checks and locks remain enforced.
- Invalid app/backend notice integration (unexpected route errors, malformed JSON/schema/state or CORS mismatch) still fails. Marketing-only releases report these optional integration problems separately. Warnings are recorded in the local release journal and sanitized backend result; no provider body/key is printed.
- All production preflight checks now run before Git commit/push. Source/head/target checks are not bypassed to accommodate provider availability.
- Generic `-EnvPatchFile` and remote `Action=Environment` remain disabled. The sanitized PM2 snapshot is deliberately not treated as a full environment snapshot. Existing Windows service identity, Node normalization and PID preservation remain intact.
- A separate, one-time, **NOTAC-only** setup updates exactly `NOTAC_API_KEY`, `NOTAC_ENABLED`, `NOTICES_ENABLED` in the existing API/worker production files. It preserves unrelated dotenv values, checks known inherited startup-key shadowing, and uses private backups and Windows ACL-preserving file replacement. No other provider, quota or retention setting is changed.
- Setup records exactly which environment files changed in a protected activation marker. The approved backend deployment uses it to select only their API/worker restarts; it verifies file hashes first. This is needed even when the Git diff contains no API/worker runtime changes. It never selects Daalshaal, unrelated services or the PM2 Windows service. No services restart during setup.
- A frozen candidate manifest permits the requested short command. It binds the Git HEAD/branch, every reviewed pending source file SHA256 and the target configuration hash. Late source/config changes, staged files, secrets or unreviewed source stop execution. `-Execute` is the explicit future authorization; preparing a candidate is not approval.

The existing uncommitted frontend work is part of the first complete application release, rather than discarded/recreated here: replay/tuner camera and trail/impact rendering, exact UAV mappings, non-destructive tuner close, popup text/action presentation, translucent/CSS controls and the screenshot save-order correction. Regression tests are included. No new backend API, SQL, authentication or intelligence-retention implementation is included in this pending diff. The current marketing homepage diff also adds the text `TESTING NEW` to its partnership tags. That existing edit is preserved and included in the candidate for explicit review; confirm it is intended before publishing. `-All` rebuilds/validates both sites and only uploads changed output objects.

**Current asset review:** the operator-supplied asset is now named `Missile-ICBM.glb` in the local checkout, replacing the earlier untracked `Others-Missile.glb` filename. This task does not rename or substitute models. The source candidate must include the current name and hashes; real Chrome visual acceptance of prior feature changes is not established by source tests.

## One unavoidable private setup action; no repeated diagnostics

Use the existing trusted private EC2 console/admin channel. Do not add a bucket, certificate, parameter, secret service, unrestricted SSM document or new instance just for credential transfer. Do not put the API key in a command, clipboard, Git, environment patch file or SSM parameter/history.

1. Locally, run:

   ```powershell
   .\scripts\release\Prepare-StratOpsSetup.ps1
   ```

   Choose a strong unique one-time passphrase of at least 24 characters at the masked prompt. The script reads the existing local NOTAC key directly, encrypts it using scrypt-derived AES-256-GCM with fresh random salt/IV, and writes `.generated/stratops-release-review/setup-on-ec2.ps1`. Only ciphertext, reviewed runner bytes/hashes and fixed setup code are in that generated block. The passphrase/key are not stored in the block or printed. Do not use an easily guessed repeated phrase. This is local preparation, not an AWS upload.

2. Review that generated file and paste its **single PowerShell block** into the existing privileged private EC2 console. Enter the same passphrase at its masked prompt. **Never submit the interactive block through SSM, a recorded/transcribed/trace-enabled shell, chat, or a public bucket.** Do not disable organization logging policies; use the approved private credential-handling channel. Keep the passphrase out of clipboard/history. The key itself never needs to be displayed/copied.

   The block checks the protected ACL boundary and existing config; takes the deployment lock; validates the existing SYSTEM PM2 daemon/service via the preserved Node parser; privately checks startup shadowing of only the three selected keys; prepares both dotenv updates before replacing either; records activation and backs up/replaces files with ACL verification; installs the matching runner/common/helper bytes with backups and hashes; preserves `config.json`, SSM document version/hash, all unrelated variables and services; releases the lock; then executes **Preflight only**. It makes no AWS calls, commits, pulls, restarts or website uploads.

   Credentials are configured **on disk**, not necessarily in the running API. The block deliberately does not restart the API/worker or force provider refreshes before publication approval. Consequently its final preflight may legitimately report the old provider state as a warning. After approval, only marker-selected services restart to load their changed files. Actual successful provider retrieval is checked after that restart and is never fabricated.

   If the block stops, do not rerun blindly. Protected `setup-staging/`, `install-backups/` and the activation marker retain recovery state. A mismatched inherited startup value or unknown snapshot shape is a safe stop, not permission to rewrite PM2 configuration or enable generic patching. A partial two-file update is not a distributed transaction; review the preserved backups/hash state privately before recovery. Protected backups/staged env files contain secrets and must remain SYSTEM/Administrators-only. No claim of secure memory/disk erasure is made.

The encryption/authentication primitives use existing Node.js crypto ([documentation](https://nodejs.org/api/crypto.html)); file replacement uses Windows/.NET metadata-preserving replacement with ACL verification ([Microsoft documentation](https://learn.microsoft.com/en-us/windows/win32/fileio/moving-and-replacing-files)). This channel relies on a trusted operator, uncompromised hosts and trusted file transfer/review. Backend deployment remains privileged SYSTEM code execution on a shared server, not tenant isolation.

## First-release source approval and command

The local review artifacts are under `.generated/stratops-release-review/`:

- `reviewed-paths.json`: explicit pending source paths, excluding ignored environment files, build output, caches and runtime reports.
- `candidate.json`: frozen hashes/head/branch/config and the commit message; no credential values or ciphertext payload.
- `pending-source-review.json`: categorized source inventory and validation status for review.

Unrelated pending source cannot silently be excluded while building from it: the existing complete-source approval check remains strict. If an unrelated change appears, use a separate reviewed checkout or an explicit later scope decision; no reset/stash/automatic discard is performed. The candidate includes the prior authorized application changes and supplied GLB assets; unused generic-missile filename status is disclosed above. No `.env`, generated runtime report, secret, private provider data, dependency tree or deployment output is staged. Exact current-key scanning and the existing source-path/credential checks are run without printing the key.

After the single setup block has completed, its preflight has passed core checks, and you explicitly approve this candidate, the intended publishing command is:

```powershell
.\scripts\release-stratops.ps1 -All -Execute
```

It validates the frozen candidate, authenticates/verifies targets, builds both sites, runs production preflight **before** Git publication, verifies approved bytes, commits only listed source paths with the stored message, pushes the pinned main branch, verifies GitHub hash, invokes controlled EC2 fast-forward to the inspected SHA, installs dependencies only if required by changed manifests/locks, restarts affected/activation-marker-selected processes, uploads changed frontend assets before HTML, preserves prior hashes/Cesium releases and runtime data, invalidates each changed distribution once, verifies matching live HTML/marketing clean URLs/core API health, and records NOTAM readiness or its separate warning.

There is no automatic approval in the candidate file, no force push, reset, runtime restoration/deletion, SQL migration or destructive cleanup. Default/`-DryRun` modes remain non-publishing. Future source or target configuration edits invalidate the candidate. Build outputs are generated again during execution; the current validation build used the isolated workspace and did not refresh root deployment outputs.

## Incremental usage notice before approval

No new paid service/infrastructure/subscription is introduced. Existing S3 LIST/GET/PUT, downloads/egress, retained release objects, EC2 disk/CPU and CloudFront invalidation/cache-miss usage **can still incur incremental AWS charges**. One wildcard invalidation per changed selected distribution is at most two paths for a changed `-All` release; no remaining free account-wide allowance is assumed. The remote changed-object count cannot be determined here because AWS access is blocked. Old assets are deliberately retained for open tabs/rollback; no cleanup is enabled to reduce storage speculatively.

The marketing build still includes existing large video/PSD assets and the app has substantial media/model/vendor output. They are not silently removed or redesigned in this task. Content comparison avoids uploading unchanged objects, but an initial/mismatched origin can require substantial transfer. Normal bounded NOTAM GETs use the existing provider quota/cache/backoff; no force-refresh or quota increase is introduced. The operator-confirmed free beta has no paid overdraft, but the allowance can be exhausted and then reported as a warning.

## Verification and remaining boundary

Baseline 56 PowerShell safety scenarios remain passing. New health, disabled-environment and activation-marker tests extend PowerShell coverage to 79 scenarios; 11 Node release/source/crypto/plan tests pass. 139 targeted frontend regression tests pass. Production app and marketing builds passed in the existing isolated workspace, with existing large-asset warnings. Output integrity checks verified 72 GLBs and 392 Cesium assets. Synthetic tests do not establish live NTFS replacement, EC2 credential activation, current cloud health, real Chrome visuals or publishing success.

Steps 2/4/6 of the requested live work (EC2 key configuration, protected-runner update and fresh live preflight) are **pending the consolidated console action**, not falsely marked complete. The previous operator-verified connectivity/permissions/PM2/Git checks are accepted and have not been repeated as a manual audit. No publishing approval has been consumed.
