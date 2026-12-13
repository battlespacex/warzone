$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot '..\deploy-production.ps1'
$tokens = $null; $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($source, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'Production deploy script did not parse' }
$method = $ast.Find({ param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Get-ResponseBodyHash'
}, $true)
. ([scriptblock]::Create($method.Extent.Text))
$text = '<html>StratOps ' + [char]0x2014 + ' poster</html>'
$bytes = [Text.Encoding]::UTF8.GetBytes($text)
$stream = [IO.MemoryStream]::new($bytes)
$stream.Position = 3
$response = [pscustomobject]@{ RawContentStream = $stream; Content = [Text.Encoding]::GetEncoding(1252).GetString($bytes) }
$local = [IO.MemoryStream]::new($bytes)
if ($response.Content -ceq $text) { throw 'Fixture must produce different decoded strings' }
if ((Get-ResponseBodyHash $response) -cne (Get-FileHash -InputStream $local -Algorithm SHA256).Hash) { throw 'Identical HTML bytes were rejected' }
if ($stream.Position -ne 3) { throw 'Response stream position was lost' }
$changed = [IO.MemoryStream]::new([Text.Encoding]::UTF8.GetBytes($text + ' '))
if ((Get-ResponseBodyHash $response) -ceq (Get-FileHash -InputStream $changed -Algorithm SHA256).Hash) { throw 'Changed bytes were accepted' }
Write-Host 'Poster response byte-integrity checks passed.'
