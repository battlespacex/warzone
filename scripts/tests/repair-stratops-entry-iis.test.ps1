$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$errorsFound=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $repo 'scripts/release/Repair-StratOpsEntryIis.ps1'),[ref]$null,[ref]$errorsFound)
if ($errorsFound) { throw ($errorsFound|Out-String) }
foreach ($fn in $ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst]},$false)) {
    . ([scriptblock]::Create($fn.Extent.Text))
}
$approved=Read-EntryXml (Get-Content -LiteralPath (Join-Path $repo 'apps/api/web.config') -Raw)
$live=Read-EntryXml @"
<configuration><system.webServer><rewrite><rules>
<rule name="ReverseProxyApi"><match url="^api/(.*)$" /><action type="Rewrite" url="http://localhost:8080/{R:1}" /></rule>
<rule name="ReverseProxy"><match url="(.*)" /><action type="Rewrite" url="http://localhost:8080/{R:1}" /></rule>
</rules><outboundRules><rule name="Unrelated"><match serverVariable="RESPONSE_Test" pattern="^x$" /><action type="Rewrite" value="y" /></rule></outboundRules></rewrite></system.webServer></configuration>
"@
$changes=@(Merge-EntryRules $live $approved)
if ($changes.Count -ne 4) { throw 'Expected four approved gateway additions.' }
$names=@($live.SelectNodes('//rules/rule')|ForEach-Object name)
if (($names -join ',') -cne 'BlockPublicEntryRootAlias,ReverseProxyApi,ReverseProxy') { throw 'Inbound alias block must precede proxy.' }
$names=@($live.SelectNodes('//outboundRules/rule')|ForEach-Object name)
if (($names -join ',') -cne 'Unrelated,StratOpsEntryRootContinue,StratOpsEntryRootReturnToMarketing,StratOpsEntryRootClearRedirectMarker') { throw 'Unexpected outbound order or unrelated rule change.' }
if (@(Merge-EntryRules $live $approved).Count) { throw 'Repeated recovery must be a no-op.' }
$first=$live.SelectSingleNode("//outboundRules/rule[@name='StratOpsEntryRootContinue']")
$last=$live.SelectSingleNode("//outboundRules/rule[@name='StratOpsEntryRootClearRedirectMarker']")
$null=$last.ParentNode.InsertBefore($last,$first)
if (!@(Merge-EntryRules $live $approved).Count -or @(Merge-EntryRules $live $approved).Count) { throw 'Misordered gateway rules were not recovered idempotently.' }
$live.SelectSingleNode("//rules/rule[@name='ReverseProxyApi']/action").SetAttribute('url','http://localhost:8081/{R:1}')
$refused=$false
try { $null=Merge-EntryRules $live $approved } catch { $refused=$_.Exception.Message -like '*reverse proxy differs*' }
if (!$refused) { throw 'Unsafe proxy drift accepted.' }
'PASS: scoped rule merge, alias precedence, unrelated rule retention, repeat, ordering repair and proxy drift refusal.'
