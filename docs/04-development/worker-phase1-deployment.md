# Worker Phase 1 deployment and rollback

Prepared on 2026-12-06 for review. Production execution requires the operator's separate approval.

Phase 1 needs a `warzone-worker` restart to load the updated Node.js source. There is no worker compilation step. The protected backend runner runs `npm ci --omit=dev --ignore-scripts` in `apps/worker` when the worker package manifest or lockfile changes. This synchronizes the installed dependency tree and removes the obsolete parent package link as part of the normal install. Validate the install and reporting module resolution in an isolated checkout before scheduling production, especially if the Windows worker has open dependency files or a different Node version. The worker startup must use its existing production environment and PM2 identity.

The Phase 1 changes require no API or frontend restart, website build, S3 upload or CloudFront invalidation. That scope depends on the full diff from the actual EC2 revision, including already committed changes that EC2 has yet to receive, and the absence of pending non-worker service activation. The protected runner automatically derives services from that diff. `-RestartWorker` can add a restart and cannot restrict an incoming diff to worker changes.

## Prepare the reviewed candidate

1. Use a separate clean release checkout. Preserve the current working tree and index. Build the candidate on the approved release branch baseline and confirm the actual EC2 revision through controlled `Preflight`. The cached local `origin/main` was `e78bdf1` at review time. Live EC2 and GitHub state must be checked at release time.
2. Include the Phase 1 runtime and manifest files below. In `index.js` take only the runtime bounds import, the two cache replacements and `readPositiveIntegerEnv`. Exclude the earlier reporting import and `startReportingLoop` hunks. In `intelligence-normalizer.js` take only the matcher cache and its three call-site updates. Exclude the earlier `region` and `country` assignment changes. Review the baseline differences for the included modules. Keep existing reporting, status, UI and generated output work out of the candidate.
3. Tests, benchmark script and baseline fixture can accompany the reviewed source. Run the focused tests and syntax checks in the isolated candidate. In that checkout verify `apps/worker` can install from its lockfile with the runner's flags, then verify worker module resolution including Playwright, PDF.js and the two source-tree reporting helpers. Use a test environment and synthetic inputs for any runtime smoke test. The current local tests used installed dependencies and did not certify a clean production dependency install.
4. Inspect `git diff --name-status <verified-ec2-commit> <reviewed-candidate-commit>` before release approval. The effective runtime diff should contain only the worker paths below. Resolve incomplete release journals through the established procedure. Stop if preflight reports pending NOTAC activation or any condition that would select another process or change production configuration. Save the approved diff and the dependency install result with the release review.

| Phase 1 runtime scope | Paths |
| --- | --- |
| Worker manifests | `apps/worker/package.json`, `apps/worker/package-lock.json` |
| Worker entry and polling | `apps/worker/src/index.js`, `apps/worker/src/runtime-bounds.js`, `apps/worker/src/aircraft-live-poller.js`, `apps/worker/src/naval-live-poller.js`, `apps/worker/src/warzone-siren-poller.js` |
| Naval and AIS | `apps/worker/src/ais-worker.js`, `apps/worker/src/tracking/merge.js`, `apps/worker/src/tracking/naval/providers/aisstream.js`, `apps/worker/src/tracking/naval/providers/ais-expiry.js` |
| Conflict processing | `apps/worker/src/conflict-feed-runner.js`, `apps/worker/src/conflict-supabase-writer.js`, `apps/worker/src/intelligence-normalizer.js` |

## Execute after approval

1. Save the verified baseline EC2 revision, service uptime and sanitized PID summary, worker freshness and backlog indicators, total and worker CPU, RAM and CPU credit balance. Use the installed protected runner under its verified identity and existing SSM permissions. Keep the current env files, capture outputs and report directories out of the release.
2. From the isolated release checkout, preview the existing backend-only Git workflow. With a clean, reviewed candidate commit on the configured release branch, use the commands below. The execute form can publish the commit to GitHub and fast-forward EC2. Ensure both actions are covered by the release approval.

   ```powershell
   .\scripts\release-stratops.ps1 -Backend -DryRun
   .\scripts\release-stratops.ps1 -Backend -Execute
   ```

   For a reviewed, uncommitted candidate in the separate clean checkout instead, use the existing `-ApprovedPathsFile` and `-CommitMessage` workflow. The approval file must contain the exact reviewed changes. The dirty working tree used for Phase 1 verification is unsuitable for either execution path. Avoid routine, `-All` and `-LocalPackage` modes for this release. The backend-only Git path uses existing SSM and Git access without transferring a new S3 artifact.

3. Record the release ID and both journals. Confirm the protected server journal selected only `warzone-worker` and any dependency reinstallation was limited to `apps/worker`. Confirm worker online, unselected PM2 PIDs unchanged and existing endpoint health green. Verify worker-specific behavior separately from API health by checking existing feed timestamps, backlog and scheduled work indicators across normal cycles. Compare equivalent workload periods for total CPU, worker memory and CPU credits. A healthy API alone cannot verify ingestion freshness.

## Roll back a regression

1. Use the recorded latest attempted release ID. Keep new releases paused while investigating a failed or uncertain operation. Check the journal's file hashes, backups, dependency packages and selected services. If the runner reports an uncertain hash, ambiguous SSM receipt or missing backup, stop and inspect the actual protected state before trying again.
2. After approval, use the protected rollback from the same local release state. Replace the placeholder with the exact recorded ID.

   ```powershell
   .\scripts\release-stratops.ps1 -Rollback -ReleaseId '<release-id>' -DryRun
   .\scripts\release-stratops.ps1 -Rollback -ReleaseId '<release-id>' -Execute
   ```

3. The runner verifies the restore set, restores previous executable files and manifests from backup, reinstalls the prior worker dependency tree if recorded, and restarts the services in that journal. Added files can remain on disk without being imported. Git history stays at the deployed revision and the restored files leave a recovery diff. Reconcile that diff and the approved release branch before another deployment. Check the worker's data freshness and the other processes' PIDs again. Use the existing rollback backup retention and preserve historical runtime data.

Validation included local source inspection of `release-stratops.ps1`, `release/source-tools.cjs` and `release/Invoke-StratOpsBackend.ps1`, plus the local worker tests and build checks. `-Backend -DryRun` exited successfully with the app, marketing and local-package flags off. It previews the selected mode and does not inspect the actual EC2 revision or predict its service set. The production install, restart, rollback and EC2 acceptance targets remain unverified for this candidate.
