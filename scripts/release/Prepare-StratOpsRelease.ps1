[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$ApprovedPathsFile,[string]$CommitMessage='Release reviewed StratOps application and deployment automation')
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Release.Common.ps1')
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$request=$null
Push-Location $root
try {
    $changed=@((Invoke-ReleaseNative git @('diff','--name-only','HEAD')) -split '\r?\n')+@((Invoke-ReleaseNative git @('ls-files','--others','--exclude-standard')) -split '\r?\n')
    $state=@{head=(Invoke-ReleaseNative git @('rev-parse','HEAD'));branch=(Invoke-ReleaseNative git @('branch','--show-current'));staged=@((Invoke-ReleaseNative git @('diff','--cached','--name-only')) -split '\r?\n'|Where-Object{$_});changed=@($changed|Where-Object{$_ -and $_ -notmatch '^(production|public-site|\.generated)/'}|Sort-Object -Unique)}
    $paths=Get-Content -LiteralPath $ApprovedPathsFile -Raw|ConvertFrom-Json
    $request=[IO.Path]::GetTempFileName();Write-ReleaseJson @{state=$state;paths=@($paths);message=$CommitMessage} $request
    $config=Join-Path $PSScriptRoot 'targets.json'
    $json=Invoke-ReleaseNative node @('scripts/release/source-tools.cjs','plan',$root,$request,'unused',$config)
    $directory=Join-Path $root '.generated/stratops-release-review';New-Item -ItemType Directory -Path $directory -Force|Out-Null
    [IO.File]::WriteAllText((Join-Path $directory 'candidate.json'),$json,(New-Object Text.UTF8Encoding $false))
    Write-Host 'Candidate prepared, not approved or published. Review candidate.json; explicit -All -Execute will authorize only these unchanged bytes.'
}finally{if($request){Remove-Item -LiteralPath $request -Force};Pop-Location}
