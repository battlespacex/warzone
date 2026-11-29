$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$path=Join-Path $root 'scripts/release/Recover-StratOpsEc2Setup.ps1'
$tokens=$null;$parseErrors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$parseErrors)
if($parseErrors.Count){throw 'Recovery script parse failed.'}
# Load functions only. The privileged, fixed-production-path entry point NEVER runs.
foreach($fn in $tree.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)){Invoke-Expression $fn.Extent.Text}
$pass=0
function Assert-True($condition,[string]$Message){if(!$condition){throw $Message};$script:pass++}
function Assert-Fails([scriptblock]$Body,[string]$Message){$failed=$false;try{& $Body}catch{$failed=$true};Assert-True $failed $Message}
$sandbox=Join-Path $root ('.generated/release-recovery-tests/'+[guid]::NewGuid().ToString('N'))
$repo=Join-Path $sandbox 'repo';$stage=Join-Path $sandbox 'stage';$backup=Join-Path $sandbox 'backup';$install=Join-Path $sandbox 'install'
New-Item -ItemType Directory -Path $stage,$backup,$install,(Join-Path $repo 'apps/api'),(Join-Path $repo 'apps/worker')|Out-Null
$plan=@(foreach($component in @('api','worker')){
    $target=Join-Path $repo ('apps/'+$component+'/.env.production');$staged=Join-Path $stage ($component+'.env.new')
    [IO.File]::WriteAllText($target,'SYNTHETIC_OLD');[IO.File]::WriteAllText($staged,'SYNTHETIC_NEW')
    [pscustomobject]@{component=$component;target=$target;staged=$staged;before=(Get-RecoveryHash $target);after=(Get-RecoveryHash $staged)}
})
$marker=[pscustomobject]@{files=($plan|ConvertTo-Json|ConvertFrom-Json)}
$decodedPlan=$plan|ConvertTo-Json|ConvertFrom-Json
$decodedRows=@($decodedPlan|Where-Object{$null -ne $_})
Assert-True ($decodedRows.Count -eq 2) 'Windows PowerShell JSON plan enumeration failed'
Assert-RecoveryPlan $decodedRows $marker $repo $stage;$pass++
Assert-RecoveryPlan $plan $marker $repo $stage;$pass++
$marker.files[0].after='0'*64
Assert-Fails {Assert-RecoveryPlan $plan $marker $repo $stage} 'Mismatched activation marker accepted'
$marker.files[0].after=$plan[0].after
$wrong=@($plan[0],$plan[0]);Assert-Fails {Assert-RecoveryPlan $wrong $marker $repo $stage} 'Duplicate components accepted'
$old=$plan[1].staged;$plan[1].staged=Join-Path $sandbox 'foreign.env.new'
Assert-Fails {Assert-RecoveryPlan $plan $marker $repo $stage} 'Foreign staged path accepted';$plan[1].staged=$old
$apiBackup=Join-Path $backup 'api.env.production'
Assert-True ((Get-RecoveryEnvState $plan[0] $apiBackup) -eq 'pending') 'Original environment not pending'
[IO.File]::WriteAllText($plan[0].target,'CONCURRENT_EDIT')
Assert-Fails {Get-RecoveryEnvState $plan[0] $apiBackup} 'Unrecognized environment was accepted'
[IO.File]::WriteAllText($plan[0].target,'SYNTHETIC_NEW')
Assert-Fails {Get-RecoveryEnvState $plan[0] $apiBackup} 'Completed API without original backup was accepted'
[IO.File]::WriteAllText($apiBackup,'SYNTHETIC_OLD')
Assert-True ((Get-RecoveryEnvState $plan[0] $apiBackup) -eq 'complete') 'Interrupted API replacement not recognized'
# Exercise state transitions with real synthetic files. NTFS File.Replace is denied
# by this execution sandbox, so replacement and ACL decisions are injected doubles.
# Actual Windows replacement/SYSTEM ACLs require validation on the EC2 console.
$script:acl='synthetic-unchanged-acl';$script:protected=@();$script:failBackup=$false
function Get-Acl {param($LiteralPath) return [pscustomobject]@{Sddl=$script:acl}}
function Assert-RecoveryAcl {param([string]$Path,[switch]$Private) Assert-RecoveryPath $Path}
function Protect-RecoveryBackup {param([string]$Path) if($script:failBackup){throw 'SYNTHETIC_PRIVATE_ERROR'};$script:protected+=@($Path)}
function Invoke-RecoveryReplacement([string]$Source,[string]$Target,$Backup){
    if($Backup){if(Test-Path -LiteralPath $Backup){throw 'Test double refuses overwriting backup'};[IO.File]::WriteAllBytes($Backup,[IO.File]::ReadAllBytes($Target))}
    [IO.File]::WriteAllBytes($Target,[IO.File]::ReadAllBytes($Source))
}
$apiHash=Get-RecoveryHash $plan[0].target
Complete-RecoveryEnv $plan[0] $apiBackup
Assert-True ((Get-RecoveryHash $plan[0].target) -eq $apiHash -and (Get-RecoveryHash $apiBackup) -eq $plan[0].before) 'Completed API was rewritten or backup lost'
$workerBackup=Join-Path $backup 'worker.env.production'
$script:failBackup=$true
Assert-Fails {Complete-RecoveryEnv $plan[1] $workerBackup} 'Injected post-replacement ACL failure was ignored'
Assert-True ($script:RecoveryStage -eq 'environment.worker.backup-acl') 'Failure stage did not identify backup hardening'
Assert-True ((Get-RecoveryHash $plan[1].target) -eq $plan[1].after -and (Get-RecoveryHash $workerBackup) -eq $plan[1].before) 'Interrupted replacement lost expected data/backup'
$script:failBackup=$false
Complete-RecoveryEnv $plan[1] $workerBackup
Complete-RecoveryEnv $plan[1] $workerBackup
Assert-True ((Get-RecoveryHash $workerBackup) -eq $plan[1].before -and (Test-Path -LiteralPath $plan[1].staged)) 'Retry overwrote original backup or consumed original staged file'
[IO.File]::WriteAllText($workerBackup,'BAD_BACKUP')
Assert-Fails {Complete-RecoveryEnv $plan[1] $workerBackup} 'Corrupt original backup accepted'
Assert-True ((Get-RecoveryHash $plan[1].target) -eq $plan[1].after) 'Corrupt backup caused live target modification'
$name='Release.Common.ps1';$runnerTarget=Join-Path $install $name;$runnerSource=Join-Path $stage $name
[IO.File]::WriteAllText($runnerTarget,'OLD_RUNNER');[IO.File]::WriteAllText($runnerSource,'NEW_RUNNER')
$item=[pscustomobject]@{name=$name;before=(Get-RecoveryHash $runnerTarget);after=(Get-RecoveryHash $runnerSource);sddl=$script:acl}
Complete-RecoveryRunner $item $stage $install $backup
Complete-RecoveryRunner $item $stage $install $backup
Assert-True ((Get-RecoveryHash $runnerTarget) -eq $item.after -and (Get-RecoveryHash (Join-Path $backup ('recovery-'+$name+'.original'))) -eq $item.before) 'Runner install/retry failed to preserve original'
$script:acl='CHANGED_ACL'
Assert-Fails {Complete-RecoveryRunner $item $stage $install $backup} 'Retry accepted changed runner ACL'
$script:acl=$item.sddl
[IO.File]::WriteAllText($runnerTarget,'FOREIGN_RUNNER')
Assert-Fails {Complete-RecoveryRunner $item $stage $install $backup} 'Unrecognized runner overwritten'
$text=[IO.File]::ReadAllText($path)
Assert-True ($text -notmatch 'Read-Host|Unseal|FromBase64String|-Action Deploy|-Action Restart|git.*pull|Remove-Item') 'Recovery regenerated credentials, published, or removed retained state'
Assert-True ($text -match '\$configHash=Get-RecoveryHash' -and $text -match 'Get-RecoveryHash \$activation\) -ne \$markerHash') 'Configuration/activation integrity gate missing'
Assert-True ($text -match 'STRATOPS_RECOVERY_STOPPED stage=' -and $text -notmatch 'WriteLine\(\$_|WriteLine\(\$_.Exception') 'Sanitized stage reporting missing'
$template=Join-Path $root 'scripts/release/Setup-StratOpsEc2.template.ps1'
$null=[Management.Automation.Language.Parser]::ParseFile($template,[ref]$tokens,[ref]$parseErrors)
Assert-True ($parseErrors.Count -eq 0) 'Setup template no longer parses'
Assert-True ([IO.File]::ReadAllText($template) -match 'NONPUBLISHING_SETUP_STOPPED stage=') 'Future setup failures remain generic'
# Constructor smoke check uses disposable in-memory security objects, no live ACL writes.
$acl=[Security.AccessControl.FileSecurity]::new()
$rule=[Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[Security.AccessControl.FileSystemRights]::FullControl,[Security.AccessControl.AccessControlType]::Allow)
$acl.AddAccessRule($rule)
Assert-True (@($acl.Access).Count -eq 1) 'Typed Windows ACL constructor failed'
Write-Host "PASS: $pass setup recovery scenarios; synthetic files only, no production entry point executed."
