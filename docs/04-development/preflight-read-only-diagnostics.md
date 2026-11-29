# Identify a failed controlled Preflight without changing production

The old final catch suppresses the original error, so its message/exit code **cannot identify the failed check**. Successful AWS/SSM/GitHub/PM2 connectivity and `/health` do not prove every additional Preflight assertion passed. No production cause is confirmed by source inspection alone.

No commands in the diagnostic section deploy, stage/commit/push/pull, reset/restore files, create a PM2 daemon, restart services, change IAM/SSM or enable cleanup. Do not rerun a release to obtain diagnostics. The standalone diagnostic code needs no protected-runner upgrade and no AWS document change.

## Run the standalone read-only probe

Local file: `scripts/release/Diagnose-StratOpsPreflight.ps1`.

Use the same **existing SYSTEM execution context** that was already verified. Do not create a scheduled task, service, new daemon, session permission or unrestricted SSM grant to obtain SYSTEM access. The fixed deployment SSM document intentionally cannot execute an arbitrary diagnostic script; do not weaken it. An existing Administrator console can run these read-only checks too, but the `caller.system` row will be false and Git PATH/auth/ACL results may differ from SYSTEM.

You do not need to write a diagnostic file on EC2. Copy the complete local diagnostic file contents into this scriptblock in the existing EC2 PowerShell session:

```powershell
& {
    # Paste the complete contents of scripts/release/Diagnose-StratOpsPreflight.ps1 here.
}
```

The diagnostic file itself is the exact, complete PowerShell command body; the placeholder above is a paste location, not a runnable substitute. If the reviewed diagnostic file is already available through the existing approved admin channel, the equivalent command is:

```powershell
& 'C:\path-to-existing-reviewed-copy\Diagnose-StratOpsPreflight.ps1' | Format-Table -AutoSize
```

Do not dot-source `Invoke-StratOpsBackend.ps1` or execute its entry point for this investigation. The ordinary Preflight creates/opens its maintenance lock and may create its backup directory; the standalone diagnostic does neither. It opens an **existing** lock read-only, if present, and does not test write permissions by creating a file. Missing lock/directory rows are informational: they do not prove that creation would fail. A held lock or unreadable ACL must be investigated, not removed.

The probe outputs only fixed stage identifiers, pass/fail booleans, required process counts, sanitized native exit codes, bounded HTTP status and a recognized notice service-state enum. It never prints raw config, PM2 JSON/environment values, Git remote URLs, exception messages, notice/provider payloads or headers containing credentials. Its temporary `PM2_HOME=C:\pm2` selector applies only to that PowerShell process and is restored in `finally`; no registry/system/supervisor environment change is made.

Only after the daemon PID, Node/PM2 identity and SYSTEM owner pass does it issue `pm2 jlist` to the existing daemon. Never run an unguarded `pm2 jlist`/`pm2 status` when its daemon is absent: PM2 can auto-start a daemon. HTTP probes are ordinary local GETs, one bounded notices request, with existing cache/quota behavior. No force-refresh or provider-specific request is sent. Provider accounting/cache activity can still occur as part of an ordinary API GET.

## Additional exact read-only commands

These blocks run on EC2. Keep raw ACL/source-status output private; share the sanitized results or stage identifier.

### 1. Config shape, protected script parsing and directory presence

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $install = 'C:\ProgramData\StratOpsDeploy'
    try { $config = Get-Content -LiteralPath (Join-Path $install 'config.json') -Raw | ConvertFrom-Json }
    catch { [pscustomobject]@{Stage='config.read';Passed=$false}; return }
    $runnerTokens=$null; $runnerErrors=$null; $commonTokens=$null; $commonErrors=$null
    $null = [Management.Automation.Language.Parser]::ParseFile((Join-Path $install 'Invoke-StratOpsBackend.ps1'),[ref]$runnerTokens,[ref]$runnerErrors)
    $null = [Management.Automation.Language.Parser]::ParseFile((Join-Path $install 'Release.Common.ps1'),[ref]$commonTokens,[ref]$commonErrors)
    [pscustomobject]@{
        CallerIsSystem = ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value -eq 'S-1-5-18')
        RunnerParses = ($runnerErrors.Count -eq 0)
        CommonParses = ($commonErrors.Count -eq 0)
        RepositoryMatches = ($config.Repository -ceq 'C:\websites\warzone-worker\warzone')
        BackupRootMatches = ($config.BackupRoot -ceq 'C:\ProgramData\StratOpsDeploy\releases')
        BranchMatches = ($config.Branch -ceq 'main')
        OriginMatches = ($config.GitUrl -ceq 'https://github.com/battlespacex/warzone.git')
        RepositoryExists = (Test-Path -LiteralPath $config.Repository -PathType Container)
        BackupRootExists = (Test-Path -LiteralPath $config.BackupRoot -PathType Container)
    }
}
# Read ACLs only; do not run /grant, /reset, /inheritance or any other ACL mutation:
icacls.exe 'C:\ProgramData\StratOpsDeploy'
icacls.exe 'C:\ProgramData\StratOpsDeploy\releases'
```

The runner's fixed destination comparison uses case-sensitive string equality. A semantically equivalent but differently spelled/cased configured path can fail that check. Diagnose the boolean; do not silently rewrite the protected config. Missing/malformed JSON properties, blocked script execution policy, parser errors, unreadable files or mismatched runner/common versions can fail before ordinary process/HTTP checks. Paired script hashes already verified by the operator should not be changed just to retry.

### 2. Source/runtime Git separation

```powershell
& {
    $ErrorActionPreference='Stop'
    Push-Location 'C:\websites\warzone-worker\warzone'
    try {
        git rev-parse --verify HEAD
        # Inspect any path output privately; these commands never change Git state:
        git diff --cached --name-only
        git ls-files --unmerged
        git status --porcelain=v1 --untracked-files=all -- . ':(top,literal,exclude).generated/reports'
        git status --porcelain=v1 --untracked-files=all -- ':(top,literal).generated/reports'
    } finally { Pop-Location }
}
```

Expected: cached diff, conflict list and source-only status empty. Runtime-only status may contain the four deleted historical report images. Those deletions are allowed and must remain untouched. Staged runtime changes, conflicts, tracked changes elsewhere in `.generated/`, untracked application code and actual source changes remain blockers. Do not use stash, skip-worktree, assume-unchanged, reset, restore or clean to make this pass. The standalone probe compares branch/origin in memory without exposing raw URLs.

### 3. Minimal NOTAM check independent of PM2/Git

This uses the operator-confirmed local port 8080 and the existing bounded query. The full probe checks the actual protected endpoint configuration too.

```powershell
& {
    $ErrorActionPreference='Stop'
    $url='http://127.0.0.1:8080/notices?minLat=11&maxLat=43&minLon=23&maxLon=65&limit=1&military=all&status=live'
    try {
        $r=Invoke-WebRequest -UseBasicParsing -Uri $url -Method Get -Headers @{Origin='https://app.stratops.space'} -TimeoutSec 30
    } catch {
        $status=0
        if ($_.Exception.PSObject.Properties['Response'] -and $_.Exception.Response) { $status=[int]$_.Exception.Response.StatusCode }
        [pscustomobject]@{Stage='notam.http';Passed=$false;HTTP=$status}
        return
    }
    try { $d=$r.Content|ConvertFrom-Json } catch { [pscustomobject]@{Stage='notam.json';Passed=$false;HTTP=[int]$r.StatusCode}; return }
    $hasState=$null -ne $d -and $null -ne $d.PSObject.Properties['state']
    $hasNotices=$null -ne $d -and $null -ne $d.PSObject.Properties['notices']
    [pscustomobject]@{
        HTTP=[int]$r.StatusCode
        StateAccepted=($hasState -and $d.state -in @('ready','stale'))
        NoticesFieldPresent=$hasNotices
        CorsMatches=($r.Headers['Access-Control-Allow-Origin'] -eq 'https://app.stratops.space')
    }
}
```

No full response body should be pasted. A `200` with `state: unconfigured/unavailable`, HTML instead of JSON, missing `notices`, or absent/mismatched CORS still fails Preflight. Empty notices alone do **not** fail the gate. Provider errors such as 401/403/429/503 must be investigated with existing configuration and quota controls, not bypassed. A successful `/health` does not establish a working `/notices` route.

## Every reachable Preflight failure condition

| Stage | What can fail |
| --- | --- |
| Before script entry | PowerShell execution policy/parsing, parameter binding/validation (`Action`, release ID, commit SHA, service names, artifact hash), SSM environment interpolation/wrapper invocation. These may fail before any runner marker is available. |
| `bootstrap.common` | Missing, unreadable, blocked or invalid `Release.Common.ps1`, or a mismatched installed helper file. |
| `config.read` | Missing/unreadable/invalid JSON or missing required config properties while loading. |
| `config.paths` | Exact protected repository/backup-root comparison fails. |
| `repository.directory` | Repository missing/inaccessible, or changing the current directory fails. |
| `state.directory` | Existing backup directory access or its creation fails (permissions/disk/path). Diagnostics do not create it. |
| `state.lock` | Opening/creating the exclusive maintenance lock fails: competing runner, permissions, disk/path. Do not remove it to bypass a running operation. |
| `pm2.daemon.pid` | PID file absent/unreadable/noninteger, or its process is gone/inaccessible. |
| `pm2.daemon.identity` | CIM query fails, PID points to something other than Node with a PM2 `Daemon.js` command, or required fields are inaccessible. |
| `pm2.daemon.owner` | CIM owner lookup fails or owner is not SYSTEM. |
| `pm2.list.native` | Fixed `pm2.cmd` missing/inaccessible, insufficient pipe/daemon access, or CLI exits nonzero. |
| `pm2.list.json` | CLI output is not valid JSON (including banners/errors mixed into output). |
| `pm2.process.<name>.unique` | Each of `warzone-api`, `warzone-worker`, `warzone-frontend` must exist exactly once; malformed row/name fields can also fail here. |
| `pm2.process.<name>.status` | Entry/metadata missing or status is not `online`. Preflight does not use the rollback-only unhealthy allowance. |
| `pm2.process.<name>.environment` | Explicit PM2 `NODE_ENV` missing or not exactly `production`. An app's internally loaded dotenv values are not a substitute for this supervisor startup requirement. |
| `pm2.process.<name>.directory` | `pm_cwd` missing/invalid or normalized path does not match the fixed API/worker/frontend directory. |
| `git.head` | Git unavailable in SYSTEM's PATH, repository access/trust issue, command nonzero or repository/HEAD unreadable. |
| `git.origin` | Reading origin fails or its exact value differs from protected config; HTTPS versus SSH, trailing changes or embedded authentication can cause inequality. Do not print the actual URL. |
| `git.branch` | Reading branch fails or branch differs from config (including detached HEAD). |
| `git.index` | Cached diff command fails or any staged change exists, including runtime files. |
| `git.conflicts` | Unmerged-index query fails or conflicts remain anywhere. |
| `git.source.status` | Git status fails (including unsupported Git/pathspec options) or application/source changes remain outside the exact runtime-report exclusion. |
| `git.runtime.status` | Runtime-only status query itself fails. Runtime differences are counted, not rejected. |
| `api.endpoint.hosts` | Missing/invalid URI properties, or either configured health/notice host is not literal `127.0.0.1`. |
| `api.health` | Connection/refusal/TLS/HTTP/JSON/shape error, or false/missing `ok`, through the bounded readiness wait (15 attempts). |
| `notam.http` | Configured notice GET fails, times out or returns an HTTP error. |
| `notam.json` | Notice body cannot be parsed as JSON. |
| `notam.state` | Missing/unreadable state or value outside `ready`/`stale`. |
| `notam.shape` | `notices` field is absent. The existing gate is unchanged. |
| `notam.cors` | `Access-Control-Allow-Origin` does not exactly match `https://app.stratops.space`. |
| Final serialization/teardown | Exception formatting success JSON, disposing the lock or restoring location. Unexpected failures here need private inspection; do not infer a provider failure from them. |

The diagnostic also marks its own `diagnostic.*.endpoint.safe` checks: it only requests port 8080 `/health` and bounded `/notices` with limit 1, loopback host, HTTP(S), no user-info and no force/unknown query flags. If these safety rows fail, inspect the endpoint config privately; it does not probe an arbitrary configured URL. These diagnostic-only bounds do not replace or bypass the runner's existing checks.

**Not reached by `Action=Preflight`:** Git fetch/pull or runtime commit guard, local/GitHub release hash comparison, installing dependencies, environment patching/CMS/private artifact storage, release snapshots/rollback/latest-release checks, PM2 restarts, S3 upload/invalidation, database migration/cleanup. Do not change those systems to fix a Preflight error without evidence.

## Sanitized reporting correction (local only)

The local runner now records fixed validation-stage identifiers, including separate PM2 status/environment/directory and NOTAM HTTP/JSON/state/shape/CORS gates. The outer catch includes bootstrap/config/location errors previously outside it and emits only:

```text
STRATOPS_VALIDATION_FAILED stage=pm2.process.warzone-frontend.environment
```

That is an example, **not a diagnosis of this failure**. Failed native commands may append a numeric `native_exit=128`; their stdout/stderr, arguments, exception text and environment values remain suppressed. The SSM caller extracts only that fixed marker and identifies the stage without echoing other remote output. All rejection criteria and runtime/source protections remain in force.

The changed `Invoke-StratOpsBackend.ps1` and `Release.Common.ps1` are a matched pair. They have **not** been copied to EC2. After separate approval, use the already reviewed protected-runner backup/hash/ACL update procedure for those two files, preserving `config.json` and the running applications. The SSM document content/path is unchanged, so this reporting correction does not require any AWS document/IAM/resource update or service restart. The standalone read-only probe can be used immediately by pasting it into the existing shell without that upgrade.

Share only the failed stage(s), pass/fail rows, native exit code and bounded HTTP status. Do not send `pm2 env`, raw `pm2 jlist`, environment/config files, full notice JSON, native error dumps or provider inventories.

## Local verification

31 release safety scenarios, 13 runtime/source-boundary scenarios, 12 reporting/privacy checks and 7 source/environment tests passed (63 total). Tests inject private PM2/provider/Git/exception fixture values and verify none appear in sanitized output. They also verify missing/wrong frontend `NODE_ENV`, invalid status/directory, and remote failure-marker propagation without echoing other SSM output. PowerShell parsing and Git whitespace checks passed. App and marketing builds passed in the existing isolated validation workspace, with existing large-asset warnings; normal deployment outputs were not refreshed.

Files changed: `scripts/release/Invoke-StratOpsBackend.ps1` (validation stage calls, bootstrap catch, fixed error marker), `scripts/release/Release.Common.ps1` (stage/summary helpers, numeric native exit metadata and safe SSM marker extraction), `scripts/tests/release-stratops.test.ps1` (remote failure privacy regression), and `docs/04-development/single-command-deployment.md` (link/operator status). New files: the standalone diagnostic script, `scripts/tests/release-preflight-diagnostics.test.ps1`, and this runbook. No live EC2 execution, protected-file update, AWS API mutation, deployment, Git write, service restart or paid service was performed. The failed production gate remains unconfirmed until the operator runs the read-only probes.
