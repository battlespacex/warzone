# Independent static-site publication. Never commits, pushes, calls SSM or restarts services.
# Shares the existing workstation release lock; retains the original backend journal.
function Read-WebsiteReleasePointer([string]$Directory){
    $pointer=Join-Path $Directory 'latest.txt'
    if(!(Test-Path -LiteralPath $pointer)){return $null}
    $id=(Get-Content -LiteralPath $pointer -Raw).Trim()
    if($id -notmatch '^\d{8}T\d{6}Z-[a-f0-9]{8}$'){throw 'Invalid release pointer.'}
    $entry=Get-Content -LiteralPath (Join-Path $Directory ($id+'/release.json')) -Raw|ConvertFrom-Json
    if($entry.Id -cne $id){throw 'Release pointer/journal mismatch.'}
    return $entry
}
function Assert-WorkstationReleaseReady([string]$StateRoot){
    $previous=Read-WebsiteReleasePointer $StateRoot
    if($previous -and !$previous.Complete -and
        !(Read-ReleaseReconciliation (Join-Path $StateRoot ($previous.Id+'/release.json')) $previous)){
        throw 'Reconcile or roll back the unfinished release before another execution.'
    }
}
function Assert-IndependentWebsiteLane([string]$StateRoot,[switch]$ForRoutine,[switch]$ForRollback){
    if(!$ForRoutine){return}
    $web=Read-WebsiteReleasePointer (Join-Path $StateRoot 'website-only')
    if(!$web){return}
    if(!$web.Complete){throw 'Independent website release unfinished. Repeat its original website command before another release.'}
    $primary=Read-WebsiteReleasePointer $StateRoot
    if($primary -and !$primary.Complete -and $web.BlockedRoutineReleaseId -eq $primary.Id -and
        !(Read-ReleaseReconciliation (Join-Path $StateRoot ($primary.Id+'/release.json')) $primary)){
        if($ForRollback -and !@($primary.Sites).Count){return} # explicit backend-only recovery, never replay an older website
        throw 'Backend recovery is still required. An independent website release superseded the old site build; do not replay that older build.'
    }
}
function Get-WebsiteSnapshotManifest([string]$Root,[string[]]$Names,$Config){
    foreach($name in $Names){
        $dir=Join-Path $Root $Config.$name.BuildDirectory
        $item=Get-Item -LiteralPath $dir
        if(!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe website output root.'}
        foreach($entry in Get-ChildItem -LiteralPath $dir -Recurse -Force){
            if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unsafe website output entry.'}
            if(!$entry.PSIsContainer){
                $key=$entry.FullName.Substring($dir.Length+1).Replace('\','/')
                # Same output boundary as Get-SitePlan, applied before snapshot creation.
                if($key -notmatch '^(assets/|pages/|poster/|partials/|(?:index\.html|404\.html|cesium-assets\.json|stratops-access\.js|favicon\.ico|robots\.txt|sitemap\.xml|web\.config)$)' -or $key -match '(?i)(^|/)\.|(^|/)(secrets?|credentials|confikey)([./_-]|$)|\.(env|pem|key|pfx|p12|map|sqlite|db)$'){throw 'Unexpected/private file in website output.'}
                [pscustomobject]@{Path=$entry.FullName.Substring($Root.Length+1).Replace('\','/');Hash=(Get-FileHash -LiteralPath $entry.FullName).Hash}
            }
        }
    }
}
function Assert-WebsiteSnapshot([string]$Root,[string[]]$Names,$Config,$Manifest){
    $actual=@(Get-WebsiteSnapshotManifest $Root $Names $Config)
    if($actual.Count -ne @($Manifest).Count){throw 'Website snapshot file count changed.'}
    $expected=@{};foreach($file in $Manifest){$expected[$file.Path]=$file.Hash}
    foreach($file in $actual){if(!$expected.ContainsKey($file.Path) -or $expected[$file.Path] -ne $file.Hash){throw 'Website snapshot changed.'}}
}
function Invoke-IndependentWebsiteRelease([string]$Root,$Config,[string[]]$Names,[switch]$Preview){
    $lock=$null;$pushed=$false;$scratch=$null;$journalPath=$null
    try{
        Set-ReleaseValidationStage 'website.arguments'
        $Names=@($Names|Sort-Object -Unique)
        if(!$Names.Count -or @($Names|Where-Object{$_ -notin @('App','Marketing')}).Count){throw 'Select App or Marketing.'}
        Assert-RoutineTargets $Config $Root
        Push-Location $Root;$pushed=$true
        Set-ReleaseValidationStage 'website.source'
        $source=Get-RoutineSource $Root
        if($source.branch -cne $Config.Branch -or (Invoke-ReleaseNative git @('remote','get-url',$Config.GitRemote)) -cne $Config.GitUrl -or @($source.staged).Count){throw 'Repository or index differs from the approved release target.'}
        Write-Host ('Website scope: '+($Names -join ', ')+'; local build only; no Git push, SSM or service restart.')
        if($Preview){Write-Host 'Preview only. No build, journal or AWS operation performed.';return}
        Ensure-ReleaseSso $Config
        Write-Host 'Cost notice: changed S3 files and one CloudFront invalidation per changed distribution may incur existing AWS usage charges.'
        $stateRoot=Join-Path $Root '.generated/stratops-releases'
        New-Item -ItemType Directory -Path $stateRoot -Force|Out-Null
        Set-ReleaseValidationStage 'website.lock'
        $lock=[IO.File]::Open((Join-Path $stateRoot '.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
        $primary=Read-WebsiteReleasePointer $stateRoot
        if($primary -and !$primary.Complete -and @($primary.Sites).Count){throw 'Earlier release has website plans. Resolve its site publication before independent release.'}
        if($primary -and !$primary.Complete -and $primary.BackendAttempted){Write-Host 'Backend remains unverified. This operation preserves its journal and does not activate backend changes.' -ForegroundColor Yellow}
        $webRoot=Join-Path $stateRoot 'website-only';New-Item -ItemType Directory -Path $webRoot -Force|Out-Null
        $journal=Read-WebsiteReleasePointer $webRoot
        if($journal -and !$journal.Complete){
            if($journal.PSObject.Properties['RollbackStarted'] -and $journal.RollbackStarted){throw 'Finish the website rollback before publishing again.'}
            if($journal.Account -ne $Config.ExpectedAccountId -or $journal.Instance -ne $Config.InstanceId -or ($journal.Scope -join ',') -cne ($Names -join ',')){throw 'Unfinished website release scope or target differs. Repeat its original command.'}
            $dir=Join-Path $webRoot $journal.Id;$snapshot=Join-Path $dir 'snapshot';$journalPath=Join-Path $dir 'release.json'
            Set-ReleaseValidationStage 'website.resume-integrity';Assert-WebsiteSnapshot $snapshot $Names $Config $journal.OutputFiles
            Write-Host ('Resuming saved website snapshot '+$journal.Id+'; newer local changes will require another run after completion.')
        }else{
            Set-ReleaseValidationStage 'website.build'
            $null=Invoke-ReleaseNative npm @('run','build');Remove-OutputThumbs $Root
            if('App' -in $Names){Set-ReleaseValidationStage 'website.app-assets';& (Join-Path $Root 'scripts/deploy-production.ps1') -SkipBuild -ValidateOnly;if(!$?){throw 'App asset validation failed.'}}
            if('Marketing' -in $Names){Set-ReleaseValidationStage 'website.marketing-assets';$null=Invoke-ReleaseNative node @('scripts/verify-marketing-build.cjs','--marketing-only')}
            Set-ReleaseValidationStage 'website.source-integrity'
            $after=Get-RoutineSource $Root
            if($after.head -ne $source.head -or @($after.staged).Count){throw 'Source revision or index changed during build.'}
            Assert-RoutineSourceUnchanged $source.files $after
            $manifest=@(Get-WebsiteSnapshotManifest $Root $Names $Config)
            if(!$manifest.Count){throw 'Empty website build.'}
            foreach($name in $Names){$prefix=$Config.$name.BuildDirectory+'/';$keys=@($manifest|Where-Object Path -like ($prefix+'*')|ForEach-Object{$_.Path.Substring($prefix.Length)});if(!$keys.Count){throw 'Empty selected website build.'};Assert-SiteTarget $Config $Config.$name $keys -CheckEntryGateway}
            # App compatibility cannot be inferred from Git HEAD or PM2 online status.
            if('App' -in $Names){Set-ReleaseValidationStage 'website.public-api';if(!(Invoke-RestMethod -Uri 'https://api.battlespacex.com/health' -TimeoutSec 30).ok){throw 'Public API health failed.'};$null=Get-OptionalNotamHealth -Uri 'https://api.battlespacex.com/notices?limit=1' -IntegrationRequired}
            $id=(Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')+'-'+[guid]::NewGuid().ToString('N').Substring(0,8)
            $dir=Join-Path $webRoot $id;New-Item -ItemType Directory -Path $dir|Out-Null;$scratch=$dir
            $snapshot=Join-Path $dir 'snapshot';New-Item -ItemType Directory -Path $snapshot|Out-Null
            foreach($file in $manifest){
                $from=Join-Path $Root $file.Path;$to=Join-Path $snapshot $file.Path
                if((Get-Item -LiteralPath $from).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Source snapshot entry changed.'}
                New-Item -ItemType Directory -Path (Split-Path $to) -Force|Out-Null
                Copy-Item -LiteralPath $from -Destination $to
            }
            Assert-WebsiteSnapshot $snapshot $Names $Config $manifest
            $blocked=if($primary -and !$primary.Complete){$primary.Id}else{''}
            $primaryId=if($primary){$primary.Id}else{''}
            $primarySiteCount=if($primary){@($primary.Sites).Count}else{0}
            $journal=[pscustomobject]@{Id=$id;Account=$Config.ExpectedAccountId;Instance=$Config.InstanceId;Commit=$source.head;PrimaryReleaseId=$primaryId;PrimarySiteCount=$primarySiteCount;Scope=$Names;SourceFiles=@($source.files);OutputFiles=$manifest;Sites=@();BackendAttempted=$false;BlockedRoutineReleaseId=$blocked;Complete=$false}
            $journalPath=Join-Path $dir 'release.json';Write-ReleaseJson $journal $journalPath
            [IO.File]::WriteAllText((Join-Path $webRoot 'latest.txt'),$id);$scratch=$null
        }
        foreach($name in $Names){
            $directory=Join-Path $snapshot $Config.$name.BuildDirectory
            $entry=@($journal.Sites|Where-Object Name -eq $name)
            if(!$entry.Count){Set-ReleaseValidationStage ('website.'+$name.ToLowerInvariant()+'.plan');$plan=@(Get-SitePlan $Config $Config.$name $directory (Join-Path $dir ($name+'-backup')));foreach($item in $plan){Set-RoutineField $item 'PriorSHA256' $(if($item.Backup){(Get-FileHash -LiteralPath $item.Backup).Hash}else{''})};$journal.Sites+=@([pscustomobject]@{Name=$name;Plan=$plan});Write-ReleaseJson $journal $journalPath;$entry=@($journal.Sites|Where-Object Name -eq $name)}
            if($entry.Count -ne 1){throw 'Duplicate website plan.'}
            Assert-WebsiteBackups $entry[0]
            Resume-RoutineSite $Config $entry[0] $directory $journalPath $journal
        }
        $journal.Complete=$true;Write-ReleaseJson $journal $journalPath
        Write-Host ('WEBSITE DEPLOYMENT COMPLETE: '+($Names -join ', ')+'; live HTML verified; no Git push or EC2 change. Release '+$journal.Id) -ForegroundColor Green
        if($journal.BlockedRoutineReleaseId){Write-Host ('Backend release still requires recovery: '+$journal.BlockedRoutineReleaseId) -ForegroundColor Yellow}
        # Keep bounded completed website snapshots; never touch the primary release directory.
        $old=@(Get-ChildItem -LiteralPath $webRoot -Directory|Where-Object Name -match '^\d{8}T\d{6}Z-[a-f0-9]{8}$'|Sort-Object Name -Descending|Select-Object -Skip ([Math]::Max(2,[int]$Config.KeepReleases)))
        foreach($entry in $old){$saved=Join-Path $entry.FullName 'release.json';if((Test-Path -LiteralPath $saved) -and (Get-Content -LiteralPath $saved -Raw|ConvertFrom-Json).Complete -and !($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)){Remove-Item -LiteralPath $entry.FullName -Recurse -Force}}
    }catch{
        $category=if($_.Exception.Data['StratOpsCategory']){$_.Exception.Data['StratOpsCategory']}else{'validation'}
        $code=if($null -ne $_.Exception.Data['StratOpsNativeExitCode']){$_.Exception.Data['StratOpsNativeExitCode']}else{1}
        [Console]::Error.WriteLine(('WEBSITE_DEPLOY_FAILED stage='+$script:ReleaseValidationStage+' category='+$category+' exit='+$code+'; no backend operation submitted.'))
        if($_.Exception.Data['StratOpsSafeHint']){[Console]::Error.WriteLine([string]$_.Exception.Data['StratOpsSafeHint'])}
        if($script:ReleaseValidationStage -eq 'website.lock'){[Console]::Error.WriteLine('Check for an unfinished website release or an active deployment; do not delete its journal.')}
        if($script:ReleaseValidationStage -eq 'website.resume-integrity'){[Console]::Error.WriteLine('Saved website snapshot failed verification. Do not overwrite the saved files.')}

        $failure=[InvalidOperationException]::new('Website deployment stopped.');$failure.Data['StratOpsReported']=$true;throw $failure
    }finally{
        # A snapshot with a persisted journal is retained, even if pointer persistence was interrupted.
        if($scratch -and !(Test-Path -LiteralPath (Join-Path $scratch 'release.json'))){Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue}
        if($lock){$lock.Dispose()};if($pushed){Pop-Location}
    }
}

function Assert-WebsiteBackups($Entry){
    foreach($item in @($Entry.Plan)){
        if($item.Backup){
            if(!$item.PSObject.Properties['PriorSHA256'] -or !(Test-Path -LiteralPath $item.Backup -PathType Leaf) -or (Get-FileHash -LiteralPath $item.Backup).Hash -ne $item.PriorSHA256){throw 'Saved website backup differs from its recorded hash.'}
        }
    }
}
function Invoke-IndependentWebsiteRollback([string]$Root,$Config){
    $lock=$null
    try{
        Set-ReleaseValidationStage 'website.rollback.target'
        Assert-RoutineTargets $Config $Root;Ensure-ReleaseSso $Config
        $stateRoot=Join-Path $Root '.generated/stratops-releases';$webRoot=Join-Path $stateRoot 'website-only'
        if(!(Test-Path -LiteralPath $webRoot -PathType Container)){throw 'No independent website release exists.'}
        $lock=[IO.File]::Open((Join-Path $stateRoot '.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
        $journal=Read-WebsiteReleasePointer $webRoot
        if(!$journal -or $journal.Account -ne $Config.ExpectedAccountId -or $journal.Instance -ne $Config.InstanceId -or $journal.BackendAttempted){throw 'Invalid website rollback target.'}
        if($journal.PSObject.Properties['RolledBack'] -and $journal.RolledBack){Write-Host 'Latest website release already rolled back.';return}
        $primary=Read-WebsiteReleasePointer $stateRoot;$primaryId=if($primary){$primary.Id}else{''}
        if($journal.PrimaryReleaseId -cne $primaryId -or ($primary -and @($primary.Sites).Count -ne $journal.PrimarySiteCount) -or ($primary -and !$primary.Complete -and @($primary.Sites).Count)){throw 'A different primary release may have published sites; rollback would risk overwriting a newer release.'}
        $journalPath=Join-Path $webRoot ($journal.Id+'/release.json')
        Set-ReleaseValidationStage 'website.rollback.integrity'
        # Validate every restore candidate before making any remote writes.
        $restoreRows=@()
        foreach($entry in @($journal.Sites)){
            $site=$Config.($entry.Name);Assert-SiteTarget $Config $site @($entry.Plan|ForEach-Object Key);Assert-WebsiteBackups $entry
            foreach($item in @($entry.Plan|Where-Object{$_.Uploaded -and $_.Backup})){
                $tmp=[IO.Path]::GetTempFileName()
                try{
                    $metadata=Invoke-ReleaseAws $Config @('s3api','get-object','--bucket',$site.Bucket,'--key',$item.Key,'--expected-bucket-owner',$Config.ExpectedAccountId,$tmp,'--output','json')|ConvertFrom-Json
                    $hash=(Get-FileHash -LiteralPath $tmp).Hash
                    if($hash -ne $item.SHA256 -and $hash -ne $item.PriorSHA256){throw 'Remote object changed outside this release.'}
                    if($item.PSObject.Properties['MetadataOnly'] -and $item.MetadataOnly){
                        if($hash -ne $item.PriorSHA256){throw 'Remote metadata-only asset bytes changed.'}
                        if(!(Test-SiteMetadata $item $metadata -Prior)){
                            if(!(Test-SiteMetadata $item $metadata)){throw 'Remote website metadata changed outside this release.'}
                            $restoreRows+=@([pscustomobject]@{Name=$entry.Name;Item=$item;Metadata=$metadata})
                        }
                    }elseif($hash -ne $item.PriorSHA256){$restoreRows+=@([pscustomobject]@{Name=$entry.Name;Item=$item})}
                }finally{Remove-Item -LiteralPath $tmp -Force}
            }
        }
        Set-RoutineField $journal 'RollbackStarted' $true;$journal.Complete=$false;Write-ReleaseJson $journal $journalPath
        foreach($entry in @($journal.Sites)){
            $site=$Config.($entry.Name)
            Set-ReleaseValidationStage ('website.rollback.'+$entry.Name.ToLowerInvariant())
            foreach($row in @($restoreRows|Where-Object Name -eq $entry.Name|Sort-Object @{Expression={$_.Item.Key -match '\.html$'}},@{Expression={$_.Item.Key}})){
                $item=$row.Item;$meta=$item.PriorMetadata
                if((Get-FileHash -LiteralPath $item.Backup).Hash -ne $item.PriorSHA256){throw 'Backup changed during rollback.'}
                if($item.PSObject.Properties['MetadataOnly'] -and $item.MetadataOnly){
                    $metadataArgs=@{}
                    if ($item.PSObject.Properties['RepairCacheControl']) { $metadataArgs.CacheControl=Get-SiteMetadataValue $meta 'CacheControl' }
                    Set-SiteObjectContentType $Config $site $item.Key $row.Metadata $meta.ContentType @metadataArgs
                    continue
                }
                $restore=@('s3','cp',$item.Backup,"s3://$($site.Bucket)/$($item.Key)",'--content-type',$meta.ContentType,'--cache-control',$(if($meta.PSObject.Properties['CacheControl']){$meta.CacheControl}else{'no-cache'}),'--only-show-errors')
                foreach($header in @(@('ContentEncoding','--content-encoding'),@('ContentLanguage','--content-language'),@('ContentDisposition','--content-disposition'),@('Expires','--expires'),@('WebsiteRedirectLocation','--website-redirect'))){if($meta.PSObject.Properties[$header[0]] -and $meta.($header[0])){$restore+=@($header[1],[string]$meta.($header[0]))}}
                $metadataFile=$null
                try{if($meta.PSObject.Properties['Metadata'] -and @($meta.Metadata.PSObject.Properties).Count){$metadataFile=[IO.Path]::GetTempFileName();Write-ReleaseJson $meta.Metadata $metadataFile;$restore+=@('--metadata',('file://'+$metadataFile))};$null=Invoke-ReleaseAws $Config $restore}finally{if($metadataFile){Remove-Item -LiteralPath $metadataFile -Force}}
            }
            if(@($entry.Plan|Where-Object{$_.Uploaded -and $_.Backup}).Count){
                if(!$entry.PSObject.Properties['RollbackInvalidationId']){
                    $batch=[IO.Path]::GetTempFileName()
                    try{Write-ReleaseJson @{Paths=@{Quantity=1;Items=@('/*')};CallerReference=($journal.Id+'-rollback-'+$entry.Name)} $batch;$created=Invoke-ReleaseAws $Config @('cloudfront','create-invalidation','--distribution-id',$site.Distribution,'--invalidation-batch',('file://'+$batch),'--output','json')|ConvertFrom-Json;Set-RoutineField $entry 'RollbackInvalidationId' $created.Invalidation.Id;Write-ReleaseJson $journal $journalPath}finally{Remove-Item -LiteralPath $batch -Force}
                }
                $null=Invoke-ReleaseAws $Config @('cloudfront','wait','invalidation-completed','--distribution-id',$site.Distribution,'--id',$entry.RollbackInvalidationId)
            }
        }
        Set-RoutineField $journal 'RolledBack' $true;$journal.Complete=$true;Write-ReleaseJson $journal $journalPath
        Write-Host 'Website rollback completed for retained prior objects. New asset keys are retained; verify the restored website in your browser. No backend action performed.'
    }catch{
        [Console]::Error.WriteLine(('WEBSITE_ROLLBACK_FAILED stage='+$script:ReleaseValidationStage+'; journal retained.'))
        $failure=[InvalidOperationException]::new('Website rollback stopped.');$failure.Data['StratOpsReported']=$true;throw $failure
    }finally{if($lock){$lock.Dispose()}}
}
