# Read-only companion; works without replacing the installed runner/common files.
# No deployment, Git mutation, directory creation, lock creation, PM2 restart or AWS call.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$originalPm2Home=$env:PM2_HOME;$pushed=$false
function Show-Check {
    param([string]$Stage,[bool]$Passed,[string]$Code='')
    [pscustomobject]@{Stage=$Stage;Passed=$Passed;Code=$Code}
}
function Invoke-ReadNative {
    param([string]$Program,[string[]]$Arguments)
    if(!(Get-Command $Program -ErrorAction SilentlyContinue)){throw 'EXECUTABLE_MISSING'}
    $saved=$ErrorActionPreference
    try{$ErrorActionPreference='Continue';$text=& $Program @Arguments 2>$null;$code=$LASTEXITCODE}finally{$ErrorActionPreference=$saved}
    if($code -ne 0){$e=New-Object InvalidOperationException 'NATIVE_FAILED';$e.Data['ExitCode']=[int]$code;throw $e}
    return ($text|Out-String).Trim()
}
function Show-ProbeFailure {
    param([string]$Stage,$Record)
    $code='CHECK_ERROR'
    if($Record.Exception.Data['ExitCode'] -is [int]){$code='NATIVE_EXIT_'+$Record.Exception.Data['ExitCode']}
    Show-Check $Stage $false $code
}
try{
    Show-Check 'caller.system' ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value -eq 'S-1-5-18')
    $install='C:\ProgramData\StratOpsDeploy'
    $configPath=Join-Path $install 'config.json'
    try{$config=Get-Content -LiteralPath $configPath -Raw|ConvertFrom-Json;Show-Check 'config.read' $true}catch{Show-ProbeFailure 'config.read' $_;return}
    $repo='C:\websites\warzone-worker\warzone'
    $paths=($config.Repository -ceq $repo -and $config.BackupRoot -ceq 'C:\ProgramData\StratOpsDeploy\releases')
    Show-Check 'config.paths' $paths
    if(!$paths){return}
    Show-Check 'bootstrap.common.exists' (Test-Path -LiteralPath (Join-Path $install 'Release.Common.ps1') -PathType Leaf)
    Show-Check 'repository.directory' (Test-Path -LiteralPath $repo -PathType Container)
    if(!(Test-Path -LiteralPath $repo -PathType Container)){return}
    Push-Location $repo;$pushed=$true
    Show-Check 'state.directory.exists' (Test-Path -LiteralPath $config.BackupRoot -PathType Container) 'NO_WRITE_ACCESS_PROBE'
    $lease=Join-Path $config.BackupRoot '.lock'
    if(Test-Path -LiteralPath $lease -PathType Leaf){
        $handle=$null
        try{$handle=[IO.File]::Open($lease,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite);Show-Check 'state.lock.readable' $true}
        catch{Show-Check 'state.lock.readable' $false 'LOCK_OR_READ_ACCESS_DENIED'}
        finally{if($handle){$handle.Dispose()}}
    }else{Show-Check 'state.lock.exists' $false 'NOT_PRESENT_NO_FILE_CREATED'}

    # Never call the PM2 CLI without first verifying the existing daemon.
    $env:PM2_HOME='C:\pm2';$pm2='C:\Users\Administrator\AppData\Roaming\npm\pm2.cmd';$daemonReady=$false
    Show-Check 'pm2.executable.exists' (Test-Path -LiteralPath $pm2 -PathType Leaf)
    try{
        $daemonId=0;$pidFile='C:\pm2\pm2.pid'
        if(!(Test-Path -LiteralPath $pidFile) -or ![int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(),[ref]$daemonId) -or $daemonId -le 0){throw 'INVALID_PID'}
        $daemon=Get-Process -Id $daemonId -ErrorAction Stop;Show-Check 'pm2.daemon.pid' $true
        $process=Get-CimInstance Win32_Process -Filter "ProcessId=$daemonId"
        $validDaemon = $process.CommandLine -match '(?i)pm2.*Daemon\.js'
        $validWindowsService = $process.CommandLine -match '(?i)pm2-windows-service\\src\\service\.js'
        $identity = (($validDaemon -or $validWindowsService) -and $daemon.ProcessName -eq 'node')
        Show-Check 'pm2.daemon.identity' $identity
        $owner=Invoke-CimMethod -InputObject $process -MethodName GetOwner
        $system=($owner.User -eq 'SYSTEM');Show-Check 'pm2.daemon.owner' $system
        $daemonReady=$identity -and $system
    }catch{Show-ProbeFailure 'pm2.daemon' $_}
    if($daemonReady){
        try{
            $json=Invoke-ReadNative $pm2 @('jlist');Show-Check 'pm2.list.native' $true
            try {
                $cleanJson = $json | & 'C:\Program Files\nodejs\node.exe' -e "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{try{const a=JSON.parse(s);if(!Array.isArray(a))throw Error();console.log(JSON.stringify(a.map(p=>({name:p.name,pid:p.pid,pm2_env:{status:p.pm2_env.status,NODE_ENV:p.pm2_env.NODE_ENV,pm_cwd:p.pm2_env.pm_cwd}}))))}catch(e){process.exit(1)}})" 2>$null

                if ($LASTEXITCODE -ne 0 -or !$cleanJson) {
                    throw 'PM2 JSON parsing failed.'
                }

                $rows = $cleanJson | ConvertFrom-Json
                Show-Check 'pm2.list.json' $true
            } catch {
                Show-ProbeFailure 'pm2.list.json' $_
                $rows = @()
            }
            foreach($name in @('warzone-api','warzone-worker','warzone-frontend')){
                $matches=@($rows|Where-Object name -eq $name);Show-Check "pm2.process.$name.unique" ($matches.Count -eq 1) ('COUNT_'+$matches.Count)
                if($matches.Count -ne 1){continue}
                $envRow=$matches[0].pm2_env
                $hasStatus=$null -ne $envRow.PSObject.Properties['status']
                Show-Check "pm2.process.$name.status" ($hasStatus -and $envRow.status -eq 'online')
                $hasMode=$null -ne $envRow.PSObject.Properties['NODE_ENV']
                Show-Check "pm2.process.$name.environment.present" $hasMode
                Show-Check "pm2.process.$name.environment" ($hasMode -and $envRow.NODE_ENV -eq 'production')
                $expected=if($name -eq 'warzone-api'){Join-Path $repo 'apps/api'}elseif($name -eq 'warzone-worker'){Join-Path $repo 'apps/worker'}else{$repo}
                $hasDirectory=$null -ne $envRow.PSObject.Properties['pm_cwd']
                $correct=$hasDirectory -and [IO.Path]::GetFullPath($envRow.pm_cwd).TrimEnd('\') -ieq $expected
                Show-Check "pm2.process.$name.directory" $correct
            }
        }catch{Show-ProbeFailure 'pm2.list.or.shape' $_}
    }else{Show-Check 'pm2.list.native' $false 'BLOCKED_DAEMON_NOT_VERIFIED'}

    foreach($probe in @(
        @{Stage='git.head';Args=@('rev-parse','HEAD');Expected=$null},
        @{Stage='git.origin';Args=@('remote','get-url','origin');Expected=$config.GitUrl},
        @{Stage='git.branch';Args=@('branch','--show-current');Expected=$config.Branch},
        @{Stage='git.index';Args=@('diff','--cached','--name-only');Expected=''},
        @{Stage='git.conflicts';Args=@('ls-files','--unmerged');Expected=''},
        @{Stage='git.source.status';Args=@('status','--porcelain=v1','--untracked-files=all','--','.',':(top,literal,exclude).generated/reports');Expected=''}
    )){
        try{$value=Invoke-ReadNative git $probe.Args;$ok=if($null -eq $probe.Expected){$value -match '^[a-f0-9]{40}$'}else{$value -ceq $probe.Expected};Show-Check $probe.Stage $ok}
        catch{Show-ProbeFailure $probe.Stage $_}
    }
    try{$value=Invoke-ReadNative git @('status','--porcelain=v1','--untracked-files=all','--',':(top,literal).generated/reports');Show-Check 'git.runtime.status' $true ('PRESERVED_COUNT_'+@($value -split '\r?\n'|Where-Object{$_}).Count)}catch{Show-ProbeFailure 'git.runtime.status' $_}

    # Only request the configured, bounded GET endpoints; never print response bodies.
    $health=[uri]$config.ApiHealthUrl;$notice=[uri]$config.ApiNoticeUrl
    $hosts=($health.Host -eq '127.0.0.1' -and $notice.Host -eq '127.0.0.1');Show-Check 'api.endpoint.hosts' $hosts
    $healthSafe=$hosts -and $health.Scheme -in @('http','https') -and $health.Port -eq 8080 -and $health.AbsolutePath -eq '/health' -and !$health.Query -and !$health.UserInfo
    Show-Check 'diagnostic.health.endpoint.safe' $healthSafe
    if($healthSafe){try{$body=Invoke-RestMethod -Uri $health -Method Get -TimeoutSec 10;Show-Check 'api.health' ([bool]$body.ok)}catch{Show-ProbeFailure 'api.health' $_}}
    Add-Type -AssemblyName System.Web
    $query=[Web.HttpUtility]::ParseQueryString($notice.Query)
    $noticeSafe=$hosts -and $notice.Scheme -in @('http','https') -and $notice.Port -eq 8080 -and $notice.AbsolutePath -eq '/notices' -and !$notice.UserInfo -and $query['limit'] -eq '1'
    foreach($key in $query.AllKeys){if($key -notin @('minLat','maxLat','minLon','maxLon','limit','military','status')){$noticeSafe=$false}}
    $bounds=@{}
    foreach($key in @('minLat','maxLat','minLon','maxLon')){$n=0.0;if(![double]::TryParse($query[$key],[Globalization.NumberStyles]::Float,[Globalization.CultureInfo]::InvariantCulture,[ref]$n)){$noticeSafe=$false};$bounds[$key]=$n}
    if($bounds.minLat -lt -90 -or $bounds.maxLat -gt 90 -or $bounds.minLon -lt -180 -or $bounds.maxLon -gt 180 -or $bounds.minLat -ge $bounds.maxLat -or $bounds.minLon -ge $bounds.maxLon){$noticeSafe=$false}
    Show-Check 'diagnostic.notam.endpoint.safe' $noticeSafe
    if($noticeSafe){
        try{
            $response=Invoke-WebRequest -UseBasicParsing -Uri $notice -Method Get -Headers @{Origin='https://app.stratops.space'} -TimeoutSec 30
            Show-Check 'notam.http' ($response.StatusCode -eq 200) ('HTTP_'+[int]$response.StatusCode)
            try{$body=$response.Content|ConvertFrom-Json;Show-Check 'notam.json' $true}catch{Show-ProbeFailure 'notam.json' $_;$body=$null}
            if($null -ne $body){
                $hasState=$null -ne $body.PSObject.Properties['state']
                $state=if($hasState -and $body.state -in @('ready','stale','unconfigured','unavailable')){$body.state}else{'UNKNOWN'}
                Show-Check 'notam.state' ($state -in @('ready','stale')) $state
                Show-Check 'notam.shape' ($null -ne $body.PSObject.Properties['notices'])
            }else{Show-Check 'notam.state' $false 'UNKNOWN';Show-Check 'notam.shape' $false}
            Show-Check 'notam.cors' ($response.Headers['Access-Control-Allow-Origin'] -eq 'https://app.stratops.space')
        }catch{
            $http=0
            if($_.Exception.PSObject.Properties['Response'] -and $_.Exception.Response -and $_.Exception.Response.PSObject.Properties['StatusCode']){$http=[int]$_.Exception.Response.StatusCode}
            Show-Check 'notam.http' $false ('HTTP_'+$http)
        }
    }
}catch{Show-ProbeFailure 'diagnostic.unexpected' $_}
finally{if($pushed){Pop-Location};$env:PM2_HOME=$originalPm2Home}
