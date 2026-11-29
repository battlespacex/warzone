# Generated private-console block. Never submit this interactive block to SSM history.
& {
    $ErrorActionPreference='Stop'
    Set-StrictMode -Version Latest
    $package=ConvertFrom-Json @'
__PACKAGE_JSON__
'@
    $install='C:\ProgramData\StratOpsDeploy';$repo='C:\websites\warzone-worker\warzone'
    $stamp=(Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')+'-'+[guid]::NewGuid().ToString('N').Substring(0,8)
    $stage=Join-Path $install ('setup-staging\'+$stamp);$backup=Join-Path $install ('install-backups\'+$stamp)
    $lock=$null;$ptr=[IntPtr]::Zero;$password=$null;$request=$null;$applied=@();$setupStage='config-and-privilege';$script:ReleaseValidationStage='bootstrap.common'
    try {
        if(!(Test-Path -LiteralPath (Join-Path $install 'config.json'))){throw 'Existing protected runner configuration required.'}
        $rights=[Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
        if(!$rights.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Existing privileged EC2 console required.'}
        # Require the already-installed protected ACL boundary; do not change it silently.
        $setupStage='protected-acl';$acl=Get-Acl -LiteralPath $install
        foreach($rule in $acl.Access){$sid=$rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value;if($rule.AccessControlType -eq 'Allow' -and $sid -notin @('S-1-5-18','S-1-5-32-544') -and ($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::Write)){throw 'Protected runner write ACL requires review.'}}
        $config=Get-Content -LiteralPath (Join-Path $install 'config.json') -Raw|ConvertFrom-Json
        if($config.Repository -cne $repo -or $config.BackupRoot -cne (Join-Path $install 'releases')){throw 'Protected target mismatch.'}
        New-Item -ItemType Directory -Path $stage,$backup -ErrorAction Stop|Out-Null
        $setupStage='deployment-lock';$lock=[IO.File]::Open((Join-Path $config.BackupRoot '.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
        foreach($file in $package.files){
            $setupStage='reviewed-file-validation'
            if($file.name -notin @('Invoke-StratOpsBackend.ps1','Release.Common.ps1','source-tools.cjs','environment-tools.cjs','notac-setup.cjs')){throw 'Unexpected setup file.'}
            $dest=Join-Path $stage $file.name;[IO.File]::WriteAllBytes($dest,[Convert]::FromBase64String($file.data))
            if((Get-FileHash -LiteralPath $dest).Hash.ToLowerInvariant() -ne $file.sha256){throw 'Reviewed file hash mismatch.'}
        }
        # Use the reviewed staged functions to validate the existing daemon; never start one.
        . (Join-Path $stage 'Release.Common.ps1')
        $pm2='C:\Users\Administrator\AppData\Roaming\npm\pm2.cmd';$previousPm2=$env:PM2_HOME;$env:PM2_HOME='C:\pm2'
        $tokens=$null;$errors=$null;$tree=[Management.Automation.Language.Parser]::ParseFile((Join-Path $stage 'Invoke-StratOpsBackend.ps1'),[ref]$tokens,[ref]$errors)
        if($errors.Count){throw 'Reviewed runner parse failed.'}
        $definition=$tree.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-VerifiedProcesses'},$true)
        Invoke-Expression $definition.Extent.Text
        $setupStage='pm2-validation';$null=Get-VerifiedProcesses
        $rawPm2=Invoke-ReleaseNative $pm2 @('jlist')
        $setupStage='credential-preparation';$secure=Read-Host 'One-time setup passphrase (never the API key)' -AsSecureString
        $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure);$password=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
        $request=@{mode='prepare';root=$repo;stage=$stage;password=$password;envelope=$package.envelope;pm2=$rawPm2}|ConvertTo-Json -Depth 20 -Compress
        $savedPreference=$ErrorActionPreference;$ErrorActionPreference='Continue'
        try{$result=$request|& 'C:\Program Files\nodejs\node.exe' (Join-Path $stage 'notac-setup.cjs') 2>$null;$exitCode=$LASTEXITCODE}finally{$ErrorActionPreference=$savedPreference}
        if($exitCode -ne 0){throw 'NOTAC-only setup preparation failed; no environment file was replaced. Check passphrase/startup shadowing privately.'}
        $setupStage='plan-and-activation-marker';$decodedPlan=Get-Content -LiteralPath (Join-Path $stage 'private-env-plan.json') -Raw|ConvertFrom-Json
        $plan=@($decodedPlan|Where-Object{$null -ne $_})
        $activation=Join-Path $install 'pending-notac-activation.json'
        if(@($plan).Count -and (Test-Path -LiteralPath $activation)){throw 'An earlier NOTAC setup awaits activation; preserve it and stop.'}
        foreach($item in $plan){if($item.target -notin @((Join-Path $repo 'apps/api/.env.production'),(Join-Path $repo 'apps/worker/.env.production')) -or (Get-FileHash -LiteralPath $item.target).Hash.ToLowerInvariant() -ne $item.before){throw 'Environment target changed; stop.'}}
        if(@($plan).Count){[IO.File]::WriteAllText($activation,(ConvertTo-Json -InputObject @{files=@($plan)} -Depth 10),(New-Object Text.UTF8Encoding $false))}
        foreach($item in $plan){
            $setupStage='environment.'+$item.component+'.replace'
            $priorAcl=(Get-Acl -LiteralPath $item.target).Sddl
            $old=Join-Path $backup ($item.component+'.env.production')
            [IO.File]::Replace($item.staged,$item.target,$old,$false)
            $applied+=@($item)
            # Backups need their own private DACL even when the original env file
            # had broader read permissions. The live target DACL remains unchanged.
            $setupStage='environment.'+$item.component+'.backup-acl'
            $privateAcl=New-Object Security.AccessControl.FileSecurity
            $privateAcl.SetAccessRuleProtection($true,$false)
            foreach($sid in @('S-1-5-18','S-1-5-32-544')){$rule=[Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),[Security.AccessControl.FileSystemRights]::FullControl,[Security.AccessControl.AccessControlType]::Allow);$privateAcl.AddAccessRule($rule)}
            Set-Acl -LiteralPath $old -AclObject $privateAcl
            $setupStage='environment.'+$item.component+'.verify'
            if((Get-Acl -LiteralPath $item.target).Sddl -ne $priorAcl -or (Get-FileHash -LiteralPath $item.target).Hash.ToLowerInvariant() -ne $item.after){throw 'Environment replacement verification failed.'}
        }
        foreach($file in $package.files|Where-Object name -ne 'notac-setup.cjs'){
            $setupStage='runner.'+$file.name+'.install'
            $dest=Join-Path $install $file.name
            if(Test-Path -LiteralPath $dest){$oldAcl=(Get-Acl -LiteralPath $dest).Sddl;Copy-Item -LiteralPath $dest -Destination (Join-Path $backup $file.name)}else{$oldAcl=$null}
            Copy-Item -LiteralPath (Join-Path $stage $file.name) -Destination $dest -Force
            if((Get-FileHash -LiteralPath $dest).Hash.ToLowerInvariant() -ne $file.sha256 -or ($oldAcl -and (Get-Acl -LiteralPath $dest).Sddl -ne $oldAcl)){throw 'Protected runner hash/ACL verification failed; review saved backup.'}
        }
        $lock.Dispose();$lock=$null
        Push-Location $repo
        try{$head=Invoke-ReleaseNative git @('rev-parse','HEAD')}finally{Pop-Location}
        # No pull, restart, commit, website upload or AWS resource change.
        $setupStage='production-preflight'
        & (Join-Path $install 'Invoke-StratOpsBackend.ps1') -Action Preflight -ReleaseId $stamp -Commit $head -Services none
        if(!$?){throw 'Production preflight did not pass.'}
        Write-Host 'NOTAC files configured; protected runner installed; no application service restarted or website published. Provider activation awaits approved API restart.'
    } catch {
        # No blind rollback over concurrent edits. Backups remain private for reviewed recovery.
        $detail='';if($setupStage -eq 'pm2-validation'){$detail=' validation='+$script:ReleaseValidationStage}
        [Console]::Error.WriteLine(('NONPUBLISHING_SETUP_STOPPED stage='+$setupStage+$detail+': preserve protected backup/state; no automatic retries or service restarts.'))
        throw 'Nonpublishing setup stopped; no credential or native output emitted.'
    } finally {
        if($ptr -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
        $password=$null;$request=$null;$rawPm2=$null
        if(Get-Variable previousPm2 -ErrorAction SilentlyContinue){$env:PM2_HOME=$previousPm2}
        if($lock){$lock.Dispose()}
    }
}
