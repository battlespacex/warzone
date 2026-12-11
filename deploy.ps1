[CmdletBinding()]
param(
    [Parameter(Position=0)][string]$CommitMessage,
    [switch]$App,[switch]$Marketing,[switch]$Websites,[switch]$Status,[switch]$Preview,[switch]$RollbackWebsites
)
$ErrorActionPreference='Stop'
try {
    $runner=Join-Path $PSScriptRoot 'scripts/release-stratops.ps1'
    if($Status){
        if($App -or $Marketing -or $Websites -or $Preview -or $CommitMessage -or $RollbackWebsites){throw 'Status is a standalone operation.'}
        & $runner -Status
    }elseif($App -or $Marketing -or $Websites -or $RollbackWebsites){
        if($RollbackWebsites -and ($App -or $Marketing -or $Websites -or $Preview)){throw 'Website rollback is a standalone operation.'}
        if($CommitMessage){throw 'Website-only mode publishes the local build without a Git commit. Use the ordinary full deployment for Git publication.'}
        . (Join-Path $PSScriptRoot 'scripts/release/Release.Common.ps1')
        . (Join-Path $PSScriptRoot 'scripts/release/Release.Workflow.ps1')
        . (Join-Path $PSScriptRoot 'scripts/release/Release.Websites.ps1')
        $config=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'scripts/release/targets.json') -Raw|ConvertFrom-Json
        $names=@();if($App -or $Websites){$names+=@('App')};if($Marketing -or $Websites){$names+=@('Marketing')}
        if($RollbackWebsites){Invoke-IndependentWebsiteRollback -Root $PSScriptRoot -Config $config}else{Invoke-IndependentWebsiteRelease -Root $PSScriptRoot -Config $config -Names $names -Preview:$Preview}
    }else{
        if($Preview -or [string]::IsNullOrWhiteSpace($CommitMessage)){throw 'Specify a commit message for full deployment, or -Marketing, -App or -Websites.'}
        & $runner -All -Execute -Routine -CommitMessage $CommitMessage
    }
    if(!$?){exit 1}
    exit 0
}catch{
    if(!$_.Exception.Data['StratOpsReported']){[Console]::Error.WriteLine('STRATOPS_DEPLOY_FAILED stage=bootstrap category=validation exit=1');if($_.Exception.Data['StratOpsSafeHint']){[Console]::Error.WriteLine([string]$_.Exception.Data['StratOpsSafeHint'])}}
    exit 1
}
