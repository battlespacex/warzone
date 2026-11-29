# Standalone, credential-free recovery for the verified interrupted 2026-11-29 setup.
# Transfer this file to the existing private EC2 administrator console. No publishing.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$script:RecoveryStage='bootstrap';$script:ReleaseValidationStage='bootstrap.common'
function Set-RecoveryStage([string]$Name){$script:RecoveryStage=$Name;Write-Host ('CHECK '+$Name)}
function Get-RecoveryHash([string]$Path){return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}
function Invoke-RecoveryReplacement([string]$Source,[string]$Target,$Backup){[IO.File]::Replace($Source,$Target,$Backup,$false)}
function Assert-RecoveryPath([string]$Path){
    # Check every existing ancestor, not just the final file (junctions included).
    $cursor=[IO.Path]::GetFullPath($Path)
    while($cursor){
        if(Test-Path -LiteralPath $cursor){if((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse path rejected.'}}
        $parent=Split-Path -Parent $cursor;if($parent -eq $cursor){break};$cursor=$parent
    }
}
function Assert-RecoveryAcl([string]$Path,[switch]$Private){
    Assert-RecoveryPath $Path
    $acl=Get-Acl -LiteralPath $Path
    $write=[Security.AccessControl.FileSystemRights]::Write -bor [Security.AccessControl.FileSystemRights]::Delete -bor [Security.AccessControl.FileSystemRights]::ChangePermissions -bor [Security.AccessControl.FileSystemRights]::TakeOwnership -bor [Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles
    foreach($rule in $acl.Access){
        $sid=$rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
        if($rule.AccessControlType -eq 'Allow' -and $sid -notin @('S-1-5-18','S-1-5-32-544') -and ($Private -or ($rule.FileSystemRights -band $write))){throw 'Protected ACL boundary failed.'}
    }
    $owner=$acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    if($owner -notin @('S-1-5-18','S-1-5-32-544')){throw 'Protected owner requires review.'}
}
function Protect-RecoveryBackup([string]$Path){
    Assert-RecoveryPath $Path
    # Retain owner/group metadata. Use typed constructors to avoid overload ambiguity.
    $acl=Get-Acl -LiteralPath $Path
    $acl.SetAccessRuleProtection($true,$false)
    foreach($rule in @($acl.Access)){$null=$acl.RemoveAccessRuleSpecific($rule)}
    foreach($sid in @('S-1-5-18','S-1-5-32-544')){
        $identity=[Security.Principal.SecurityIdentifier]::new($sid)
        $rule=[Security.AccessControl.FileSystemAccessRule]::new($identity,[Security.AccessControl.FileSystemRights]::FullControl,[Security.AccessControl.AccessControlType]::Allow)
        $null=$acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $Path -AclObject $acl
    Assert-RecoveryAcl $Path -Private
}
function Assert-RecoveryPlan($Plan,$Marker,[string]$Repo,[string]$Stage){
    if(@($Plan).Count -ne 2 -or @($Marker.files).Count -ne 2){throw 'Expected original two-component setup plan.'}
    foreach($component in @('api','worker')){
        $rows=@($Plan|Where-Object component -eq $component);$marks=@($Marker.files|Where-Object component -eq $component)
        if($rows.Count -ne 1 -or $marks.Count -ne 1){throw 'Duplicate/missing setup component.'}
        $item=$rows[0];$mark=$marks[0]
        if($item.target -ine (Join-Path $Repo ('apps/'+$component+'/.env.production')) -or $item.staged -ine (Join-Path $Stage ($component+'.env.new')) -or $item.before -cnotmatch '^[a-f0-9]{64}$' -or $item.after -cnotmatch '^[a-f0-9]{64}$' -or $item.before -eq $item.after){throw 'Invalid setup plan.'}
        foreach($field in @('component','target','staged','before','after')){if($item.$field -cne $mark.$field){throw 'Activation marker does not match original plan.'}}
    }
}
function Get-RecoveryEnvState($Item,[string]$Backup){
    Assert-RecoveryPath $Item.target;Assert-RecoveryPath $Item.staged;Assert-RecoveryPath $Backup
    $current=Get-RecoveryHash $Item.target
    if($current -ne $Item.before -and $current -ne $Item.after){throw 'Environment changed outside this setup.'}
    if(Test-Path -LiteralPath $Backup){if((Get-RecoveryHash $Backup) -ne $Item.before){throw 'Original backup mismatch.'}}
    elseif($current -eq $Item.after){throw 'Completed replacement has no original backup.'}
    if(Test-Path -LiteralPath $Item.staged){if((Get-RecoveryHash $Item.staged) -ne $Item.after){throw 'Staged environment mismatch.'}}
    elseif($current -eq $Item.before){throw 'Pending replacement has no staged environment.'}
    return $(if($current -eq $Item.after){'complete'}else{'pending'})
}
function Complete-RecoveryEnv($Item,[string]$Backup){
    Set-RecoveryStage ('environment.'+$Item.component+'.inspect')
    $state=Get-RecoveryEnvState $Item $Backup
    $sddl=(Get-Acl -LiteralPath $Item.target).Sddl
    if(Test-Path -LiteralPath $Backup){Set-RecoveryStage ('environment.'+$Item.component+'.backup-acl');Protect-RecoveryBackup $Backup}
    if($state -eq 'pending'){
        Set-RecoveryStage ('environment.'+$Item.component+'.replace')
        # Never overwrite an existing backup. A retry can preserve it via a disposable
        # replacement copy; the original staged file is retained for future recovery.
        $temporary=$Item.staged+'.recovery-'+[guid]::NewGuid().ToString('N')
        Copy-Item -LiteralPath $Item.staged -Destination $temporary
        Assert-RecoveryAcl $temporary -Private
        if((Get-RecoveryHash $Item.target) -ne $Item.before -or (Get-RecoveryHash $temporary) -ne $Item.after){throw 'Concurrent environment modification.'}
        $backupArgument=if(Test-Path -LiteralPath $Backup){$null}else{$Backup}
        Invoke-RecoveryReplacement $temporary $Item.target $backupArgument
        Set-RecoveryStage ('environment.'+$Item.component+'.backup-acl')
        Protect-RecoveryBackup $Backup
    }
    Set-RecoveryStage ('environment.'+$Item.component+'.verify')
    if((Get-RecoveryHash $Item.target) -ne $Item.after -or (Get-Acl -LiteralPath $Item.target).Sddl -cne $sddl -or (Get-RecoveryHash $Backup) -ne $Item.before){throw 'Environment hash/ACL verification failed.'}
    Assert-RecoveryAcl $Item.target
    Assert-RecoveryAcl $Backup -Private
}
function Complete-RecoveryRunner($Item,[string]$Stage,[string]$Install,[string]$BackupRoot){
    Set-RecoveryStage ('runner.'+$Item.name+'.inspect')
    $source=Join-Path $Stage $Item.name;$target=Join-Path $Install $Item.name;$backup=Join-Path $BackupRoot ('recovery-'+$Item.name+'.original')
    foreach($path in @($source,$target,$backup)){Assert-RecoveryPath $path}
    if((Get-RecoveryHash $source) -ne $Item.after){throw 'Reviewed runner source changed.'}
    $current=if(Test-Path -LiteralPath $target){Get-RecoveryHash $target}else{'absent'}
    if($current -ne $Item.before -and $current -ne $Item.after){throw 'Runner changed outside recovery.'}
    if(Test-Path -LiteralPath $backup){if((Get-RecoveryHash $backup) -ne $Item.before){throw 'Runner backup mismatch.'};Protect-RecoveryBackup $backup}
    if($current -eq $Item.after){
        if($Item.sddl -and (Get-Acl -LiteralPath $target).Sddl -cne $Item.sddl){throw 'Completed runner ACL mismatch.'}
        if($Item.before -notin @('absent',$Item.after) -and !(Test-Path -LiteralPath $backup)){throw 'Completed runner original backup missing.'}
        Assert-RecoveryAcl $target;return
    }
    if($current -ne 'absent' -and (Get-Acl -LiteralPath $target).Sddl -cne $Item.sddl){throw 'Runner ACL changed outside recovery.'}
    Set-RecoveryStage ('runner.'+$Item.name+'.replace')
    $temporary=Join-Path $Install ('recovery-'+[guid]::NewGuid().ToString('N')+'.tmp')
    Copy-Item -LiteralPath $source -Destination $temporary
    Assert-RecoveryAcl $temporary
    if($current -eq 'absent'){[IO.File]::Move($temporary,$target)}else{
        $backupArgument=if(Test-Path -LiteralPath $backup){$null}else{$backup}
        Invoke-RecoveryReplacement $temporary $target $backupArgument
        Protect-RecoveryBackup $backup
    }
    Set-RecoveryStage ('runner.'+$Item.name+'.verify')
    if((Get-RecoveryHash $target) -ne $Item.after -or ($Item.sddl -and (Get-Acl -LiteralPath $target).Sddl -cne $Item.sddl)){throw 'Runner hash/ACL verification failed.'}
    Assert-RecoveryAcl $target
}

$install='C:\ProgramData\StratOpsDeploy';$repo='C:\websites\warzone-worker\warzone'
$setupId='20261129T122931Z-961bfa38'
$stage=Join-Path $install ('setup-staging\'+$setupId);$backup=Join-Path $install ('install-backups\'+$setupId)
# Pinned to the five files in the ORIGINAL interrupted setup, not a new credential package.
$reviewed=[ordered]@{
    'Invoke-StratOpsBackend.ps1'='1c5651c8357523ae3beecfabc266d44c91e2ef933444203fd0519e40632c3736'
    'Release.Common.ps1'='1d820c0faa73d1386ab614e3a58023baa1247bf63c053fb21455842cbc96bd2a'
    'source-tools.cjs'='2fc2b7cdbedad4b33c92189cb82cd345c252705753b7a22e58f271c7f4ea4f22'
    'environment-tools.cjs'='48ae1e6c300a9eb737685068cc1c1d075fc6b6b498af5aa7099ae9ce982cf425'
    'notac-setup.cjs'='6feb875a60feda88f88697f480b676609483d3ae8389eb34b86f04ff72a60395'
}
$lock=$null;$previousPm2=$env:PM2_HOME;$configHash=$null;$markerHash=$null
try{
    Set-RecoveryStage 'privilege'
    $identity=[Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    if(!$identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Administrator console required.'}
    Set-RecoveryStage 'paths-and-acls'
    foreach($path in @($install,$stage,$backup,(Join-Path $install 'releases'))){Assert-RecoveryAcl $path -Private}
    $configPath=Join-Path $install 'config.json';Assert-RecoveryAcl $configPath -Private
    $configHash=Get-RecoveryHash $configPath;$config=Get-Content -LiteralPath $configPath -Raw|ConvertFrom-Json
    if($config.Repository -cne $repo -or $config.BackupRoot -cne (Join-Path $install 'releases')){throw 'Protected configuration mismatch.'}
    Set-RecoveryStage 'deployment-lock'
    $lock=[IO.File]::Open((Join-Path $config.BackupRoot '.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    Set-RecoveryStage 'staged-source-hashes'
    foreach($name in $reviewed.Keys){$path=Join-Path $stage $name;Assert-RecoveryAcl $path -Private;if((Get-RecoveryHash $path) -ne $reviewed[$name]){throw 'Staged source differs from reviewed setup.'}}
    Set-RecoveryStage 'plan-and-activation-marker'
    $planPath=Join-Path $stage 'private-env-plan.json';$activation=Join-Path $install 'pending-notac-activation.json'
    Assert-RecoveryAcl $planPath -Private;Assert-RecoveryAcl $activation -Private
    $planHash=Get-RecoveryHash $planPath;$markerHash=Get-RecoveryHash $activation
    # Windows PowerShell 5.1 emits a JSON array as one pipeline object. Enumerate
    # the decoded value explicitly so the plan has two rows on both 5.1 and 7.
    $decodedPlan=Get-Content -LiteralPath $planPath -Raw|ConvertFrom-Json
    $plan=@($decodedPlan|Where-Object{$null -ne $_});$marker=Get-Content -LiteralPath $activation -Raw|ConvertFrom-Json
    Assert-RecoveryPlan $plan $marker $repo $stage
    # Validate ALL environment inputs before replacing anything.
    foreach($item in $plan){Set-RecoveryStage ('environment.'+$item.component+'.precheck');Assert-RecoveryAcl $item.target;$null=Get-RecoveryEnvState $item (Join-Path $backup ($item.component+'.env.production'));if(Test-Path -LiteralPath $item.staged){Assert-RecoveryAcl $item.staged -Private}}
    Set-RecoveryStage 'runner-recovery-journal'
    $journalPath=Join-Path $stage 'recovery-runner-state.json'
    if(Test-Path -LiteralPath $journalPath){Assert-RecoveryAcl $journalPath -Private;$journal=Get-Content -LiteralPath $journalPath -Raw|ConvertFrom-Json}else{
        $files=@(foreach($name in $reviewed.Keys|Where-Object{$_ -ne 'notac-setup.cjs'}){
            $target=Join-Path $install $name;Assert-RecoveryPath $target
            $before='absent';$sddl='';if(Test-Path -LiteralPath $target){Assert-RecoveryAcl $target;$before=Get-RecoveryHash $target;$sddl=(Get-Acl -LiteralPath $target).Sddl}
            [pscustomobject]@{name=$name;before=$before;after=$reviewed[$name];sddl=$sddl}
        })
        $journal=[pscustomobject]@{version=1;configHash=$configHash;planHash=$planHash;markerHash=$markerHash;files=$files}
        $bytes=[Text.Encoding]::UTF8.GetBytes(($journal|ConvertTo-Json -Depth 10))
        $stream=[IO.File]::Open($journalPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
        Assert-RecoveryAcl $journalPath -Private
    }
    if($journal.version -ne 1 -or $journal.configHash -ne $configHash -or $journal.planHash -ne $planHash -or $journal.markerHash -ne $markerHash -or @($journal.files).Count -ne 4){throw 'Recovery journal changed; manual review required.'}
    foreach($name in $reviewed.Keys|Where-Object{$_ -ne 'notac-setup.cjs'}){
        $rows=@($journal.files|Where-Object name -eq $name)
        if($rows.Count -ne 1 -or $rows[0].after -ne $reviewed[$name] -or ($rows[0].before -ne 'absent' -and $rows[0].before -cnotmatch '^[a-f0-9]{64}$')){throw 'Invalid runner recovery journal.'}
        $target=Join-Path $install $name;$current=if(Test-Path -LiteralPath $target){Get-RecoveryHash $target}else{'absent'}
        if($current -notin @($rows[0].before,$rows[0].after)){throw 'Unrecognized installed runner state.'}
        Assert-RecoveryPath $target
        if($current -ne 'absent'){
            Assert-RecoveryAcl $target
            if($rows[0].sddl -and (Get-Acl -LiteralPath $target).Sddl -cne $rows[0].sddl){throw 'Installed runner ACL mismatch.'}
        }
        $saved=Join-Path $backup ('recovery-'+$name+'.original');Assert-RecoveryPath $saved
        if(Test-Path -LiteralPath $saved){if((Get-RecoveryHash $saved) -ne $rows[0].before){throw 'Saved runner original mismatch.'}}
        elseif($current -eq $rows[0].after -and $rows[0].before -notin @('absent',$current)){throw 'Saved runner original missing.'}
    }
    Set-RecoveryStage 'pm2-validation'
    . (Join-Path $stage 'Release.Common.ps1')
    $env:PM2_HOME='C:\pm2';$pm2='C:\Users\Administrator\AppData\Roaming\npm\pm2.cmd'
    $tokens=$null;$parseErrors=$null;$tree=[Management.Automation.Language.Parser]::ParseFile((Join-Path $stage 'Invoke-StratOpsBackend.ps1'),[ref]$tokens,[ref]$parseErrors)
    if($parseErrors.Count){throw 'Reviewed runner parse failed.'}
    $definition=$tree.Find({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Get-VerifiedProcesses'},$true)
    Invoke-Expression $definition.Extent.Text
    $null=Get-VerifiedProcesses
    foreach($item in $plan){Complete-RecoveryEnv $item (Join-Path $backup ($item.component+'.env.production'))}
    foreach($item in $journal.files){Complete-RecoveryRunner $item $stage $install $backup}
    Set-RecoveryStage 'final-integrity'
    if((Get-RecoveryHash $configPath) -ne $configHash -or (Get-RecoveryHash $activation) -ne $markerHash -or (Get-RecoveryHash $planPath) -ne $planHash){throw 'Protected setup metadata changed.'}
    foreach($item in $plan){if((Get-RecoveryEnvState $item (Join-Path $backup ($item.component+'.env.production'))) -ne 'complete'){throw 'Environment setup incomplete.'}}
    $lock.Dispose();$lock=$null
    Set-RecoveryStage 'production-preflight'
    Push-Location $repo
    try{$head=Invoke-ReleaseNative git @('rev-parse','HEAD')}finally{Pop-Location}
    $stamp=(Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')+'-'+[guid]::NewGuid().ToString('N').Substring(0,8)
    & (Join-Path $install 'Invoke-StratOpsBackend.ps1') -Action Preflight -ReleaseId $stamp -Commit $head -Services none
    if(!$?){throw 'Production preflight failed.'}
    Set-RecoveryStage 'complete'
    Write-Host 'RECOVERY_OK: environment files and protected runner verified; preflight passed. Activation marker retained. No services restarted or publishing performed. Return to the local release review before -All -Execute.'
}catch{
    $detail='';if($script:RecoveryStage -eq 'pm2-validation'){$detail=' validation='+$script:ReleaseValidationStage}
    # Never echo exceptions, native output, invocation text, plan values or environment.
    [Console]::Error.WriteLine(('STRATOPS_RECOVERY_STOPPED stage='+$script:RecoveryStage+$detail+'; preserve staged files, backups and activation marker.'))
    exit 1
}finally{if($lock){$lock.Dispose()};$env:PM2_HOME=$previousPm2}
