# Interrupted EC2 NOTAC setup: one-file recovery

This recovery is specifically pinned to setup `20261129T122931Z-961bfa38` and the five original reviewed file hashes. The operator reports that the API replacement completed, its original backup exists, the worker remains unchanged, and the original activation marker and staging plan remain present. These are input claims to verify on EC2, not new live measurements from the local sandbox.

The original installer hid the failed stage after replacing the API environment file. The evidence does not establish whether backup ACL hardening or replacement verification failed. The new installer template uses typed Windows ACL constructors and explicit sanitized stage reporting; the recovery checks both conditions without generating credentials again.

## Execute once in the existing private privileged EC2 console

Transfer only `scripts/release/Recover-StratOpsEc2Setup.ps1` to an existing private administrator-accessible location on EC2, for example `C:\Temp\Recover-StratOpsEc2Setup.ps1`. This file contains no credentials, encrypted credential payload or environment values. Check the transferred file's SHA256 against the local file using your normal trusted transfer mechanism. Use the existing approved execution policy; no policy bypass is required by this procedure.

```powershell
powershell.exe -NoProfile -File C:\Temp\Recover-StratOpsEc2Setup.ps1
```

No additional scripts, credential prompt, new setup package, SSM document, AWS resource, dependency installation or service restart is needed. Do not run the old generated setup block again. Do not send private environment plans or backup contents to chat.

## Recovery behavior and stop conditions

1. Require an elevated administrator console. Reject reparse points along paths, untrusted owners, and unsafe ACLs on the existing protected install/staging/backup/release directories and metadata. Verify existing repository and backup-root configuration without rewriting it. Take the existing deployment lock.
2. Verify every original staged source file against a pinned SHA256 before executing any staged function. Require the original two-component environment plan and activation marker to match exactly. Validate both environments and all staged bytes/backups before replacing either environment. An unknown hash, changed path, missing required backup or missing pending staged file stops recovery.
3. Save a durable runner recovery journal before installation. Pin its configuration/plan/marker hashes, initial runner hashes, expected replacements and existing file SDDL. Retries accept only these original or completed states; an unexpected source/hash/ACL/configuration change stops. The journal never contains environment values or credentials.
4. Validate the existing SYSTEM PM2 daemon/service and all expected processes using the original reviewed validator. This retains the PID and Node JSON parsing corrections and does not start or restart PM2.
5. If API bytes already match the after-hash, retain them and verify/harden its existing original backup. Replace only an environment still matching its before-hash, using a private disposable copy of the original staged file. Preserve the staged worker file, original backups and live SDDL; verify the result. A retry can finish backup hardening after a successful replacement without replacing the environment again.
6. Complete only missing runner/common/helper installations. Skip already matching files after verifying their ACLs and required recovery backups. Preserve existing original installer backups; write distinct recovery backups rather than overwriting originals. Never touch `config.json`, the activation marker, SSM registration or targets. `notac-setup.cjs` is verified in staging but is not installed as an operational runner helper.
7. Verify all final hashes and unchanged metadata. Release the setup lock so the installed protected runner can acquire it, then run **Preflight only** with the current EC2 Git HEAD and `-Services none`. No fetch, pull, commit, push, restart, upload or invalidation occurs. Core failures remain fatal; recognized optional NOTAM provider failures remain separate warnings. Successful on-disk configuration does not demonstrate provider activation in a running process.

Success prints `RECOVERY_OK`. The activation marker remains pending for the later explicitly approved deployment to select API/worker restarts. All recovery material remains protected and is retained; no automatic cleanup is introduced. A core preflight failure may occur after disk installation has completed: the script stops without rolling back or publishing, and a retry re-verifies completed installation before trying preflight again.

Failures print `STRATOPS_RECOVERY_STOPPED stage=...`, for example `environment.api.backup-acl`, `environment.worker.replace`, `runner.Release.Common.ps1.verify`, or `production-preflight`. PM2 validation and the installed preflight additionally provide their existing sanitized validation stage. Exception messages, environment contents and native command output are not echoed. Do not delete the marker or blindly change hashes/permissions to force a pass. Preserve the displayed stage and protected state for review. Replacement is atomic per file, not across all environment and runner files; staged files and checked backups support recovery across interruptions.

## Local verification and publishing boundary

26 new regression scenarios cover matching/mismatching plans, Windows PowerShell 5.1 JSON array enumeration, duplicate/foreign components, the completed API/pending worker state, injected post-replacement failure, repeated recovery, corrupt backups, unexpected runner edits, SDDL changes, no credential regeneration or destructive actions, and safe stage reporting. The baseline 79 PowerShell and 11 Node release checks pass. The recovery tests use real synthetic file hashes with injected replacement/ACL operations: this sandbox rejects actual `File.Replace` with access denied. Live NTFS replacement, inherited ACLs, SYSTEM PM2 state and production preflight must therefore be verified by this recovery run on EC2. The typed ACL constructor passed an in-memory Windows smoke check. Do not treat synthetic tests as successful production recovery.

After `RECOVERY_OK`, return to the local candidate review before authorizing:

```powershell
.\scripts\release-stratops.ps1 -All -Execute
```

The local candidate must be regenerated when source changes; a stale candidate must fail. The current user-supplied generic model filename is now `Missile-ICBM.glb`; preserve that rename. Review the existing marketing `TESTING NEW` text before approving publication. Builds and local preparation do not authorize publishing. The command reruns live preflight before Git publication and retains all existing source, target, PM2, runtime-report and health safety checks. Generic environment patching remains disabled. Existing S3/storage/transfer/request and CloudFront invalidation usage may incur incremental charges; recovery itself introduces no new paid resources or cloud calls.
