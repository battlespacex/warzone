# Phase 1 worker-only release candidate

The candidate is `worker-phase1.patch` under `.generated/worker-phase1/release-candidate/`. It contains 14 worker runtime and manifest paths and targets `e78bdf1244a61af967b345b28f31026f4532cc12`. The SHA-256 is `4B863EDB4716E99701650D858C9569A177D004AF93478F27DB976F83B831A40C`. The reporting hunks in `index.js` and the unrelated country and region changes in `intelligence-normalizer.js` are excluded. The current repository and index were left intact.

The protected Git runner can perform this release with a worker-only dependency install and restart. Its `Services` argument is additive, and the runner can add services from incoming Git changes or pending NOTAC activation. The runner does not enforce a worker-only service list server-side. Keep a single release operator and prevent concurrent deployments between preflight and execution. A different live baseline or a pending activation stops this procedure. No frontend build, site uploads, or new infrastructure are involved.

## 1. Workstation: verify production preflight and prepare the isolated checkout

Run the following as a PowerShell block. Use the configured `stratops-deploy` SSO session. If it has expired, renew it with `aws sso login --profile stratops-deploy`. The protected preflight checks the real server source state, PM2 identity, production environment and API health. Its readout is sanitized.

```powershell
$ErrorActionPreference = 'Stop'
$source = 'C:\DX\warzone-recovery'
$bundle = Join-Path $source '.generated\worker-phase1\release-candidate'
$checkout = 'C:\DX\stratops-worker-phase1-release'
$base = (Get-Content -LiteralPath (Join-Path $bundle 'base.txt') -Raw).Trim()
$patch = Join-Path $bundle 'worker-phase1.patch'
$pathsFile = Join-Path $bundle 'allowed-paths.json'
if ((Get-FileHash -LiteralPath $patch).Hash -ne '4B863EDB4716E99701650D858C9569A177D004AF93478F27DB976F83B831A40C') { throw 'Candidate hash mismatch' }
if (Test-Path -LiteralPath $checkout) { throw 'Use a new isolated checkout path' }
$configPath = Join-Path $source 'scripts\release\targets.json'
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
. (Join-Path $source 'scripts\release\Release.Common.ps1')
function Confirm-Phase1Baseline {
    Assert-ReleaseAccount $config
    $preflightId = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8)
    $preflight = Invoke-ControlledBackend $config 'Preflight' $preflightId $base 'none'
    if ($preflight.commit -cne $base -or @($preflight.pendingNotacRestarts | Where-Object { $_ }).Count) { throw 'EC2 baseline differs or NOTAC activation is pending. Stop.' }
    $tip = @(git ls-remote $config.GitUrl "refs/heads/$($config.Branch)")
    if ($LASTEXITCODE -or $tip.Count -ne 1 -or ($tip[0] -split '\s+')[0] -cne $base) { throw 'GitHub branch tip differs from the candidate base. Stop.' }
}
Confirm-Phase1Baseline
git clone --single-branch --branch $config.Branch $config.GitUrl $checkout
if ($LASTEXITCODE -or (git -C $checkout rev-parse HEAD) -cne $base) { throw 'Unexpected release checkout revision' }
git -C $checkout apply --check --whitespace=error $patch
if ($LASTEXITCODE) { throw 'Patch check failed' }
git -C $checkout apply $patch
if ($LASTEXITCODE) { throw 'Patch apply failed' }
$approvedPaths = Get-Content -LiteralPath $pathsFile -Raw | ConvertFrom-Json
$allowed = @($approvedPaths | Sort-Object)
$actual = @(@(git -C $checkout diff --name-only HEAD) + @(git -C $checkout ls-files --others --exclude-standard) | Sort-Object -Unique)
if (Compare-Object $allowed $actual) { throw 'The release includes unexpected paths' }
& (Join-Path $checkout 'scripts\release-stratops.ps1') -Backend -ApprovedPathsFile $pathsFile -ConfigFile $configPath -DryRun
```

## 2. AWS EC2: rehearse the dependency install and rollback away from the live checkout

Transfer only `worker-phase1.patch` to `C:\ProgramData\StratOpsDeploy\phase1-review.patch` using your established admin access. Use the production worker's Windows Node/npm toolchain and production-equivalent package registry access. Verify the running worker's Node executable and version before using these commands. The install runs twice in a fresh scratch checkout, once with the candidate manifests and once with the original manifests. Use this check to catch Windows runtime or registry incompatibilities before publishing. An interactive rehearsal cannot confirm SYSTEM-specific cache/access or live file-lock behavior. The protected runner performs the actual installation under SYSTEM.

```powershell
$ErrorActionPreference = 'Stop'
$repo = 'C:\websites\warzone-worker\warzone'
$base = 'e78bdf1244a61af967b345b28f31026f4532cc12'
$patch = 'C:\ProgramData\StratOpsDeploy\phase1-review.patch'
$scratch = Join-Path 'C:\ProgramData\StratOpsDeploy' ('phase1-check-' + [guid]::NewGuid().ToString('N'))
if ((git -C $repo rev-parse HEAD) -cne $base) { throw 'Live checkout baseline differs' }
if ((Get-FileHash -LiteralPath $patch).Hash -ne '4B863EDB4716E99701650D858C9569A177D004AF93478F27DB976F83B831A40C') { throw 'Patch hash mismatch' }
New-Item -ItemType Directory -Path $scratch | Out-Null
$archive = Join-Path $scratch 'baseline.tar'
git -C $repo archive --format=tar --output=$archive $base -- package.json package-lock.json apps/worker apps/shared dev/assets/js/warzone-event-cluster-model.js
if ($LASTEXITCODE) { throw 'Baseline archive failed' }
tar.exe -xf $archive -C $scratch
if ($LASTEXITCODE) { throw 'Baseline extraction failed' }
git -C $scratch init --quiet
if ($LASTEXITCODE) { throw 'Scratch git init failed' }
$node = 'C:\Program Files\nodejs\node.exe'
$npm = (Get-Command npm.cmd -CommandType Application).Source
& $node --version
& $npm --version
$worker = Join-Path $scratch 'apps\worker'
git -C $scratch apply --check --whitespace=error $patch
if ($LASTEXITCODE) { throw 'Candidate patch failed validation' }
git -C $scratch apply $patch
if ($LASTEXITCODE) { throw 'Candidate patch failed' }
& $npm ci --prefix $worker --omit=dev --ignore-scripts
if ($LASTEXITCODE) { throw 'Candidate install failed' }
Push-Location $worker
try {
    & $node --input-type=module -e "for(const p of ['playwright','pdfjs-dist/legacy/build/pdf.mjs','mqtt','ws','@supabase/supabase-js']) console.log(p,import.meta.resolve(p)); await import('../../dev/assets/js/warzone-event-cluster-model.js');"
    if ($LASTEXITCODE) { throw 'Worker or reporting dependency resolution failed' }
} finally { Pop-Location }
git -C $scratch apply --reverse $patch
if ($LASTEXITCODE) { throw 'Scratch rollback failed' }
& $npm ci --prefix $worker --omit=dev --ignore-scripts
if ($LASTEXITCODE) { throw 'Baseline rollback dependency install failed' }
```

## 3. Workstation: execute the approved release

After the EC2 rehearsal passes, use the same workstation session and variables. Reconfirm the baseline immediately before execution. The command commits only the approved paths, pushes normally and sends the pinned protected backend operation. It performs no website deployment. Keep the release ID from its output or the isolated checkout's `.generated\stratops-releases\latest.txt`.

```powershell
Confirm-Phase1Baseline
& (Join-Path $checkout 'scripts\release-stratops.ps1') -Backend -ApprovedPathsFile $pathsFile -CommitMessage 'Optimize StratOps worker processing' -ConfigFile $configPath -Execute
```

On EC2, inspect only the sanitized fields of the matching server journal. The expected service list is `warzone-worker` and the expected dependency package is `apps/worker`. The runner compares the unselected processes' PIDs before and after its restart.

```powershell
$releaseId = '<recorded release ID>'
$journal = Get-Content -LiteralPath "C:\ProgramData\StratOpsDeploy\releases\$releaseId\release.json" -Raw | ConvertFrom-Json
$journal | Select-Object Id, CommitBefore, CommitAfter, Complete, Services, DependencyPackages
```

Observe worker freshness and backlog over normal cycles. Compare total CPU, CPU credits, worker memory and service responsiveness against the existing baseline. The production acceptance targets remain measurement targets.

## 4. Workstation: roll back if required

First inspect the EC2 journal above. Confirm it is the latest attempt, its restore hashes and backups are available, and its selected services and dependency packages match the expected worker-only scope. For an incomplete or ambiguous release, inspect the failed stage and restore set before proceeding. Rollback is hash gated and may stop for unresolved file changes. Use the same workstation checkout that ran deployment.

```powershell
$releaseId = (Get-Content -LiteralPath (Join-Path $checkout '.generated\stratops-releases\latest.txt') -Raw).Trim()
& (Join-Path $checkout 'scripts\release-stratops.ps1') -Rollback -ReleaseId $releaseId -ConfigFile $configPath -DryRun
& (Join-Path $checkout 'scripts\release-stratops.ps1') -Rollback -ReleaseId $releaseId -ConfigFile $configPath -Execute
```

The runner restores saved source and manifests, reinstalls the previous worker dependencies if recorded and restarts only the journaled worker. New modules may remain unused. Git history stays at the deployed commit and the restored files leave a recovery diff that must be reconciled before the next release. No emergency Git reset, dependency directory cleanup or global PM2 restart is part of the procedure.

Local preparation verified patch scope and syntax, and all 92 focused tests passed against the isolated candidate with existing installed dependencies. The scratch reverse patch restored all 12 prior file hashes and the absence of both new files. The protected rollback uses its server journal and is separate from that scratch test. Live STS was blocked by the sandbox proxy. A clean local Windows dependency install was blocked by the missing offline `yaeti` tarball and the same proxy on the online retry. Live EC2 baseline, actual Node/npm compatibility and end-to-end production rollback remain unverified.
