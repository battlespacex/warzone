[CmdletBinding()]
param([Parameter(Mandatory=$true,Position=0)][ValidateNotNullOrEmpty()][string]$CommitMessage)
$ErrorActionPreference='Stop'
try {
    & (Join-Path $PSScriptRoot 'scripts/release-stratops.ps1') -All -Execute -Routine -CommitMessage $CommitMessage
    if(!$?){exit 1}
} catch {
    # Only the existing runner emits diagnostics; never echo raw native exceptions.
    if(!$_.Exception.Data['StratOpsReported']){[Console]::Error.WriteLine('STRATOPS_DEPLOY_FAILED stage=bootstrap category=validation exit=1')}
    exit 1
}
