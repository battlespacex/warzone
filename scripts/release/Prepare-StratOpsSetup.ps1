# Prepares one encrypted, nonpublishing EC2 console block; makes no AWS calls.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$ptr=[IntPtr]::Zero;$password=$null;$inputJson=$null
try {
    $secure=Read-Host 'Choose a one-time setup passphrase of at least 24 characters' -AsSecureString
    $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure);$password=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    if($password.Length -lt 24){throw 'Passphrase must contain at least 24 characters.'}
    $inputJson=@{mode='seal';root=$root;password=$password}|ConvertTo-Json -Compress
    $sealed=$inputJson|& node (Join-Path $PSScriptRoot 'notac-setup.cjs')
    if($LASTEXITCODE -ne 0 -or !$sealed){throw 'Credential sealing failed; stopped.'}
    $files=@('Invoke-StratOpsBackend.ps1','Release.Common.ps1','source-tools.cjs','environment-tools.cjs','notac-setup.cjs')|ForEach-Object{
        $path=Join-Path $PSScriptRoot $_
        [pscustomobject]@{name=$_;sha256=(Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant();data=[Convert]::ToBase64String([IO.File]::ReadAllBytes($path))}
    }
    $package=@{files=@($files);envelope=($sealed|ConvertFrom-Json)}|ConvertTo-Json -Depth 20
    $text=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'Setup-StratOpsEc2.template.ps1')).Replace('__PACKAGE_JSON__',$package)
    $directory=Join-Path $root '.generated/stratops-release-review';New-Item -ItemType Directory -Path $directory -Force|Out-Null
    $output=Join-Path $directory 'setup-on-ec2.ps1'
    [IO.File]::WriteAllText($output,$text,(New-Object Text.UTF8Encoding $false))
    Write-Host "Prepared $output. Paste its single block only into the existing private EC2 console; enter the same passphrase there. Never send it through SSM. No key was printed, uploaded or committed."
}finally{if($ptr -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)};$password=$null;$inputJson=$null}
