# Routine mode of the existing release runner. Reuses its target, SSM, asset,
# publication and health primitives; credentials remain a separate operation.
function Set-RoutineField($Object,[string]$Name,$Value){$Object|Add-Member -NotePropertyName $Name -NotePropertyValue $Value -Force}
function Ensure-ReleaseSso($Config){
    Set-ReleaseValidationStage 'aws.identity'
    try{Assert-ReleaseAccount $Config}catch{
        if(!$_.Exception.Data['StratOpsSsoExpired']){throw}
        Set-ReleaseValidationStage 'aws.sso.login'
        $null=Invoke-ReleaseAws $Config @('sso','login')
        Set-ReleaseValidationStage 'aws.identity';Assert-ReleaseAccount $Config
    }
}
function Assert-RoutineTargets($Config,[string]$Root){
    if($Root -ine 'C:\DX\warzone-recovery' -or $Config.InstanceId -cne 'i-010cc541b9ae47999' -or $Config.Branch -cne 'main' -or $Config.GitUrl -cne 'https://github.com/battlespacex/warzone.git'){throw 'Routine repository/backend target mismatch.'}
    # Preserve the previously configured marketing ID (letter O), rather than
    # changing it to the zero in the new prose. Live account/alias/origin checks
    # remain mandatory before publication; no speculative AWS target correction.
    foreach($row in @(@('App','app.stratops.space','production','warzone.battlespacex.com','E2EFV9935XX3MV'),@('Marketing','stratops.space','public-site','stratops-space-marketing','E1HY8OWJLXYV4T'))){
        $site=$Config.($row[0]);if($site.Domain -cne $row[1] -or $site.BuildDirectory -cne $row[2] -or $site.Bucket -cne $row[3] -or $site.Distribution -cne $row[4]){throw 'Routine website target mismatch.'}
    }
}
function Remove-OutputThumbs([string]$Root){
    foreach($name in @('production','public-site')){
        $directory=Join-Path $Root $name
        if(!(Test-Path -LiteralPath $directory)){continue}
        if((Get-Item -LiteralPath $directory).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse output root rejected.'}
        foreach($file in Get-ChildItem -LiteralPath $directory -File -Recurse -Force -Filter Thumbs.db){
            $cursor=$file.Directory
            while($cursor -and $cursor.FullName.Length -ge $directory.Length){if($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse output ancestor rejected.'};$cursor=$cursor.Parent}
            if($file.Name -ine 'Thumbs.db' -or !$file.FullName.StartsWith($directory+'\',[StringComparison]::OrdinalIgnoreCase) -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe thumbnail removal target.'}
            Remove-Item -LiteralPath $file.FullName -Force
        }
    }
}
function Get-RoutineSource([string]$Root){
    $changed=@((Invoke-ReleaseNative git @('diff','--name-only','HEAD')) -split '\r?\n')+@((Invoke-ReleaseNative git @('ls-files','--others','--exclude-standard')) -split '\r?\n')
    $state=@{head=(Invoke-ReleaseNative git @('rev-parse','HEAD'));branch=(Invoke-ReleaseNative git @('branch','--show-current'));staged=@((Invoke-ReleaseNative git @('diff','--cached','--name-only')) -split '\r?\n'|Where-Object{$_});changed=@($changed|Where-Object{$_}|Sort-Object -Unique)}
    $temporary=[IO.Path]::GetTempFileName()
    try{Write-ReleaseJson $state $temporary;return (Invoke-ReleaseNative node @('scripts/release/source-tools.cjs','routine-source',$Root,$temporary)|ConvertFrom-Json)}finally{Remove-Item -LiteralPath $temporary -Force}
}
function Get-RoutineOutput([string]$Root){
    return @(foreach($directory in @('production','public-site')){Get-ChildItem -LiteralPath (Join-Path $Root $directory) -Recurse -File|Where-Object Name -ine 'Thumbs.db'|ForEach-Object{
        if($_.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse output rejected.'}
        [pscustomobject]@{Path=$_.FullName.Substring($Root.Length+1).Replace('\','/');Hash=(Get-FileHash -LiteralPath $_.FullName).Hash}
    }})
}
function Assert-RoutineOutput([string]$Root,$Manifest){
    $actual=@(Get-RoutineOutput $Root)
    if($actual.Count -ne @($Manifest).Count){throw 'Saved build output count changed.'}
    $expected=@{};foreach($file in $Manifest){$expected[$file.Path]=$file.Hash}
    foreach($file in $actual){if(!$expected.ContainsKey($file.Path) -or $expected[$file.Path] -ne $file.Hash){throw 'Saved build output changed.'}}
}
function Assert-RoutineSourceUnchanged($Saved,$Current){
    $files=@($Saved);if($files.Count -ne @($Current.files).Count){throw 'Source changed during interrupted publication.'}
    foreach($file in $files){$found=@($Current.files|Where-Object path -eq $file.path);if($found.Count -ne 1 -or $found[0].sha256 -ne $file.sha256){throw 'Source changed during interrupted publication.'}}
}
function Confirm-RoutineSite($Site,[string]$Directory){
    $pages=if($Site.Domain -eq 'stratops.space'){@('index','capabilities','intelligence','contact')}else{@('index')}
    foreach($page in $pages){
        $suffix=if($page -eq 'index'){''}else{$page+'/'}
        $response=Invoke-WebRequest -UseBasicParsing -Uri ('https://'+$Site.Domain+'/'+$suffix) -TimeoutSec 30
        if($response.StatusCode -ne 200 -or $response.Headers['Content-Type'] -notmatch 'text/html' -or $response.Content -cne [IO.File]::ReadAllText((Join-Path $Directory ('pages/'+$page+'.html')))){throw 'Live website differs from intended build.'}
    }
}
function Resume-RoutineSite($Config,$Entry,[string]$Directory,[string]$JournalPath,$Journal){
    $site=$Config.($Entry.Name)
    Set-ReleaseValidationStage ('site.'+$Entry.Name.ToLowerInvariant()+'.target');Assert-SiteTarget $Config $site @($Entry.Plan|ForEach-Object Key) -CheckEntryGateway -CheckPublicationPolicy
    $pending=@()
    # Uploaded is an INTENT flag in old journals, never assume it proves success.
    $remote=@{}
    if(@($Entry.Plan|Where-Object Uploaded).Count){
        $listing=Invoke-ReleaseAws $Config @('s3api','list-objects-v2','--bucket',$site.Bucket,'--expected-bucket-owner',$Config.ExpectedAccountId,'--output','json')|ConvertFrom-Json
        if($listing.PSObject.Properties['Contents']){foreach($item in $listing.Contents){$remote[$item.Key]=$item}}
    }
    foreach($item in $Entry.Plan){
        if((Get-FileHash -LiteralPath $item.Source).Hash -ne $item.SHA256){throw 'Planned output changed.'}
        $matches=$false
        if($item.Uploaded -and $remote.ContainsKey($item.Key)){
            $tmp=[IO.Path]::GetTempFileName()
            try{
                $metadata=Invoke-ReleaseAws $Config @('s3api','get-object','--bucket',$site.Bucket,'--key',$item.Key,'--expected-bucket-owner',$Config.ExpectedAccountId,$tmp,'--output','json')|ConvertFrom-Json
                $hash=(Get-FileHash -LiteralPath $tmp).Hash;$matches=$hash -eq $item.SHA256
                if(!$matches -and (!$item.Backup -or $hash -ne (Get-FileHash -LiteralPath $item.Backup).Hash)){throw 'Remote website asset changed outside this release.'}
                if($item.PSObject.Properties['MetadataOnly'] -and $item.MetadataOnly){
                    if(!$matches){throw 'Remote metadata-only asset bytes changed.'}
                    $matches=Test-SiteMetadata $item $metadata
                    if(!$matches -and !(Test-SiteMetadata $item $metadata -Prior)){throw 'Remote website metadata changed outside this release.'}
                }
            }finally{Remove-Item -LiteralPath $tmp -Force}
        }
        if(!$matches){$pending+=@($item)}
    }
    Set-ReleaseValidationStage ('site.'+$Entry.Name.ToLowerInvariant()+'.upload')
    Publish-SitePlan $Config $site $pending $JournalPath $Journal -SkipInvalidation
    $metadataFailures=@(foreach($item in $pending){
        try{
            $head=Invoke-ReleaseAws $Config @('s3api','head-object','--bucket',$site.Bucket,'--key',$item.Key,'--expected-bucket-owner',$Config.ExpectedAccountId,'--output','json')|ConvertFrom-Json
            if(!(Test-ReleaseContentType $item.Key (Get-SiteMetadataValue $head 'ContentType')) -or
                !(Test-ReleaseCacheControl $item.Key (Get-SiteMetadataValue $head 'CacheControl'))){$item.Key}
        }catch{$item.Key}
    })
    if($metadataFailures.Count){throw ('Uploaded origin metadata could not be verified: '+($metadataFailures -join ', '))}
    if(@($Entry.Plan).Count){
        Set-ReleaseValidationStage ('site.'+$Entry.Name.ToLowerInvariant()+'.invalidation')
        if(!$Entry.PSObject.Properties['InvalidationId']){
            $batch=[IO.Path]::GetTempFileName()
            try{
                Write-ReleaseJson @{Paths=@{Quantity=1;Items=@('/*')};CallerReference=($Journal.Id+'-'+$Entry.Name)} $batch
                $created=Invoke-ReleaseAws $Config @('cloudfront','create-invalidation','--distribution-id',$site.Distribution,'--invalidation-batch',('file://'+$batch),'--output','json')|ConvertFrom-Json
                Set-RoutineField $Entry 'InvalidationId' $created.Invalidation.Id;Write-ReleaseJson $Journal $JournalPath
            }finally{Remove-Item -LiteralPath $batch -Force}
        }
        $null=Invoke-ReleaseAws $Config @('cloudfront','wait','invalidation-completed','--distribution-id',$site.Distribution,'--id',$Entry.InvalidationId)
    }
    Set-ReleaseValidationStage ('site.'+$Entry.Name.ToLowerInvariant()+'.verify');Confirm-RoutineSite $site $Directory
    Set-RoutineField $Entry 'Verified' $true;Write-ReleaseJson $Journal $JournalPath
}
function Invoke-RoutineRelease([string]$Root,$Config,[string]$CommitMessage){
    $lock=$null;$pushed=$false
    try{
        Set-ReleaseValidationStage 'routine.arguments'
        if([string]::IsNullOrWhiteSpace($CommitMessage) -or $CommitMessage.Length -gt 4096 -or $CommitMessage.Contains([char]0)){throw 'Valid commit message required.'}
        Assert-RoutineTargets $Config $Root
        Push-Location $Root;$pushed=$true
        Set-ReleaseValidationStage 'git.repository'
        $source=Get-RoutineSource $Root
        if($source.branch -cne $Config.Branch -or (Invoke-ReleaseNative git @('remote','get-url',$Config.GitRemote)) -cne $Config.GitUrl){throw 'Git target mismatch.'}
        Ensure-ReleaseSso $Config
        Write-Host 'Cost notice: existing S3 requests/storage/transfer, EC2 work and CloudFront invalidations may incur incremental AWS charges. No new infrastructure. Only changed files/distributions are published.'
        $stateRoot=Join-Path $Root '.generated/stratops-releases';New-Item -ItemType Directory -Path $stateRoot -Force|Out-Null
        Set-ReleaseValidationStage 'routine.lock'
        $lock=[IO.File]::Open((Join-Path $stateRoot '.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
        Set-ReleaseValidationStage 'routine.website-lane'
        if(Get-Command Assert-IndependentWebsiteLane -ErrorAction SilentlyContinue){Assert-IndependentWebsiteLane -StateRoot $stateRoot -ForRoutine}
        $latest=Join-Path $stateRoot 'latest.txt';$journal=$null;$prior=$null
        if(Test-Path -LiteralPath $latest){
            $id=(Get-Content -LiteralPath $latest -Raw).Trim();if($id -notmatch '^\d{8}T\d{6}Z-[a-f0-9]{8}$'){throw 'Invalid release pointer.'}
            $priorPath=Join-Path $stateRoot ($id+'/release.json')
            $prior=Get-Content -LiteralPath $priorPath -Raw|ConvertFrom-Json
            if(!$prior.Complete -and !(Read-ReleaseReconciliation $priorPath $prior)){$journal=$prior}
        }
        if(!$journal){
            $id=(Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')+'-'+[guid]::NewGuid().ToString('N').Substring(0,8)
            $journal=[pscustomobject]@{Id=$id;Account=$Config.ExpectedAccountId;Instance=$Config.InstanceId;Commit=$source.head;Sites=@();RequestedSites=@('App','Marketing');BackendAttempted=$false;Complete=$false}
            if($prior -and $prior.Complete -and $prior.Commit -eq $source.head -and !@($source.files).Count -and $prior.PSObject.Properties['OutputFiles']){
                Remove-OutputThumbs $Root
                try{Assert-RoutineOutput $Root $prior.OutputFiles;Set-RoutineField $journal 'OutputFiles' $prior.OutputFiles;Set-RoutineField $journal 'BuildComplete' $true}catch{Set-RoutineField $journal 'BuildComplete' $false}
            }
        }
        if($journal.Id -notmatch '^\d{8}T\d{6}Z-[a-f0-9]{8}$' -or $journal.Id -cne $id){throw 'Saved release ID differs from protected pointer.'}
        $releaseDir=Join-Path $stateRoot $journal.Id;New-Item -ItemType Directory -Path $releaseDir -Force|Out-Null;$journalPath=Join-Path $releaseDir 'release.json'
        if($journal.Account -ne $Config.ExpectedAccountId -or $journal.Instance -ne $Config.InstanceId){throw 'Saved release target mismatch.'}
        Set-ReleaseValidationStage 'routine.resume'
        $legacy=!$journal.PSObject.Properties['RoutineVersion']
        if($legacy -and $journal.BackendAttempted){
            if(@($journal.Sites).Count -or $source.head -ne $journal.Commit){throw 'Legacy partial publication requires unchanged source/output evidence.'}
            $backendId=Get-JournalBackendId $journal
            $verified=Invoke-ControlledBackend $Config 'ReconcilePreview' $backendId $journal.Commit 'none'
            Assert-CompletedBackendEvidence $verified $backendId $journal.Commit
            Set-RoutineField $journal 'BackendRecovery' 'completed-remote-journal'
            Set-RoutineField $journal 'RecoveredBackendCommit' $verified.commit
            Set-VerifiedBackendResult $journal $journalPath $verified $backendId $journal.Commit
        }
        # A failed local build/validation with no publication intent is safe to rebuild.
        # Preserve the old journal in place; never supersede a commit, backend or site attempt.
        if($journal.PSObject.Properties['SourceHead'] -and $journal.PSObject.Properties['BuildComplete'] -and $journal.BuildComplete -and
            !$journal.BackendAttempted -and !@($journal.Sites).Count -and
            (!$journal.PSObject.Properties['StageOwned'] -or !$journal.StageOwned) -and
            (!$journal.PSObject.Properties['PushVerified'] -or !$journal.PushVerified) -and
            !@($source.staged).Count -and $source.head -eq $journal.SourceHead -and $journal.Commit -eq $journal.SourceHead){
            $unchanged=$true
            try{Assert-RoutineSourceUnchanged $journal.SourceFiles $source}catch{$unchanged=$false}
            if(!$unchanged){
                $remote=Invoke-ReleaseNative git @('ls-remote',$Config.GitRemote,('refs/heads/'+$Config.Branch))
                if(($remote -split '\s+')[0] -ne $journal.SourceHead){throw 'Remote moved; cannot rebuild unpublished release.'}
                $snapshot=Join-Path $releaseDir ('unpublished-'+[guid]::NewGuid().ToString('N')+'.json')
                Write-ReleaseJson $journal $snapshot
                Set-RoutineField $journal 'BuildComplete' $false
                Set-RoutineField $journal 'SourceFiles' @($source.files)
                Set-RoutineField $journal 'CommitMessage' $CommitMessage
                Write-ReleaseJson $journal $journalPath
                Write-Host 'Unpublished source changed; rebuilding without discarding the release history.'
            }
        }
        if($journal.PSObject.Properties['SourceHead']){
            if($source.head -ne $journal.Commit -and $source.head -ne $journal.SourceHead){
                # Commit may have succeeded immediately before journal persistence failed.
                $parent=Invoke-ReleaseNative git @('rev-parse','HEAD^')
                $committed=@((Invoke-ReleaseNative git @('diff','--name-only',$parent,'HEAD')) -split '\r?\n'|Where-Object{$_})
                if($parent -ne $journal.SourceHead -or $committed.Count -ne @($journal.SourceFiles).Count -or @($committed|Where-Object{$_ -notin @($journal.SourceFiles.path)}).Count -or (Invoke-ReleaseNative git @('log','-1','--format=%B')) -cne $journal.CommitMessage){throw 'Git HEAD changed outside interrupted commit.'}
                foreach($file in $journal.SourceFiles){if((Get-FileHash -LiteralPath (Join-Path $Root $file.path)).Hash.ToLowerInvariant() -ne $file.sha256 -or (Invoke-ReleaseNative git @('hash-object','--',$file.path)) -ne (Invoke-ReleaseNative git @('rev-parse',('HEAD:'+$file.path)))){throw 'Interrupted commit bytes differ.'}}
                $journal.Commit=$source.head
            }
            if($journal.PSObject.Properties['PushVerified'] -and $journal.PushVerified){if(@($source.files).Count){throw 'Finish pending publication before introducing new source changes.'}}
            elseif($journal.PSObject.Properties['BuildComplete'] -and $journal.BuildComplete -and $source.head -eq $journal.SourceHead){Assert-RoutineSourceUnchanged $journal.SourceFiles $source}
        }else{Set-RoutineField $journal 'SourceHead' $source.head}
        if(@($source.staged).Count){
            if(!$journal.PSObject.Properties['StageOwned'] -or !$journal.StageOwned -or @($source.staged|Where-Object{$_ -notin @($journal.SourceFiles.path)}).Count){throw 'Unowned staged source changes rejected.'}
            foreach($path in $source.staged){if((Invoke-ReleaseNative git @('hash-object','--',$path)) -ne (Invoke-ReleaseNative git @('rev-parse',(':'+$path)))){throw 'Owned index differs from reviewed working source.'}}
        }
        if(!$journal.PSObject.Properties['PushVerified'] -or !$journal.PushVerified){
            if($source.head -eq $journal.SourceHead){Set-RoutineField $journal 'SourceFiles' @($source.files)}
            if(!$journal.PSObject.Properties['CommitMessage']){Set-RoutineField $journal 'CommitMessage' $CommitMessage}
        }
        Set-RoutineField $journal 'RoutineVersion' 1
        Write-ReleaseJson $journal $journalPath;[IO.File]::WriteAllText($latest,$journal.Id)
        Remove-OutputThumbs $Root
        if(!$journal.PSObject.Properties['BuildComplete'] -or !$journal.BuildComplete){
            Set-ReleaseValidationStage 'build.frontends';$null=Invoke-ReleaseNative npm @('run','build');Remove-OutputThumbs $Root
            Set-ReleaseValidationStage 'build.app-assets';& (Join-Path $Root 'scripts/deploy-production.ps1') -SkipBuild -ValidateOnly
            if(!$?){throw 'App asset validation failed.'}
            Set-ReleaseValidationStage 'build.marketing-assets';$null=Invoke-ReleaseNative node @('scripts/verify-marketing-build.cjs','--marketing-only')
            Set-RoutineField $journal 'OutputFiles' @(Get-RoutineOutput $Root);Set-RoutineField $journal 'BuildComplete' $true;Write-ReleaseJson $journal $journalPath
        }else{Set-ReleaseValidationStage 'build.resume-integrity';Assert-RoutineOutput $Root $journal.OutputFiles}
        foreach($name in @('App','Marketing')){$keys=@($journal.OutputFiles|Where-Object Path -like ($Config.$name.BuildDirectory+'/*')|ForEach-Object{$_.Path.Substring($Config.$name.BuildDirectory.Length+1)});Set-ReleaseValidationStage ('target.'+$name.ToLowerInvariant());Assert-SiteTarget $Config $Config.$name $keys -CheckEntryGateway}
        Set-ReleaseValidationStage 'backend.preflight'
        $preflight=Invoke-ControlledBackend $Config 'Preflight' $journal.Id $journal.Commit 'none'
        if(!$journal.PSObject.Properties['PushVerified'] -or !$journal.PushVerified){
            Set-ReleaseValidationStage 'git.source-integrity'
            if($source.head -eq $journal.SourceHead){Assert-RoutineSourceUnchanged $journal.SourceFiles (Get-RoutineSource $Root)}
            if(@($journal.SourceFiles).Count -and $source.head -eq $journal.SourceHead){
                Set-RoutineField $journal 'StageOwned' $true;Write-ReleaseJson $journal $journalPath
                Set-ReleaseValidationStage 'git.stage';$null=Invoke-ReleaseNative git (@('add','--')+@($journal.SourceFiles.path))
                $staged=@((Invoke-ReleaseNative git @('diff','--cached','--name-only')) -split '\r?\n'|Where-Object{$_})
                if($staged.Count -ne @($journal.SourceFiles).Count -or @($staged|Where-Object{$_ -notin @($journal.SourceFiles.path)}).Count){throw 'Staged source differs from eligible set.'}
                $messageFile=[IO.Path]::GetTempFileName()
                try{[IO.File]::WriteAllText($messageFile,$journal.CommitMessage,(New-Object Text.UTF8Encoding $false));Set-ReleaseValidationStage 'git.commit';$null=Invoke-ReleaseNative git @('commit','--file',$messageFile)}finally{Remove-Item -LiteralPath $messageFile -Force}
                $journal.Commit=Invoke-ReleaseNative git @('rev-parse','HEAD');Set-RoutineField $journal 'BackendVerified' $false;Write-ReleaseJson $journal $journalPath
                foreach($file in $journal.SourceFiles){if((Get-FileHash -LiteralPath (Join-Path $Root $file.path)).Hash.ToLowerInvariant() -ne $file.sha256 -or (Invoke-ReleaseNative git @('hash-object','--',$file.path)) -ne (Invoke-ReleaseNative git @('rev-parse',('HEAD:'+$file.path)))){throw 'Committed source differs from validated bytes.'}}
                if(@((Get-RoutineSource $Root).files).Count){throw 'Source changed during commit; stop before push.'}
            }
            Set-ReleaseValidationStage 'git.push'
            $remote=Invoke-ReleaseNative git @('ls-remote',$Config.GitRemote,('refs/heads/'+$Config.Branch))
            if(($remote -split '\s+')[0] -ne $journal.Commit){$null=Invoke-ReleaseNative git @('push',$Config.GitRemote,('HEAD:refs/heads/'+$Config.Branch))}
            $remote=Invoke-ReleaseNative git @('ls-remote',$Config.GitRemote,('refs/heads/'+$Config.Branch))
            if(($remote -split '\s+')[0] -ne $journal.Commit){throw 'GitHub release hash mismatch.'}
            Set-RoutineField $journal 'PushVerified' $true;Write-ReleaseJson $journal $journalPath
        }else{
            Set-ReleaseValidationStage 'git.resume-remote'
            $remote=Invoke-ReleaseNative git @('ls-remote',$Config.GitRemote,('refs/heads/'+$Config.Branch))
            if(($remote -split '\s+')[0] -ne $journal.Commit){throw 'GitHub changed after interrupted publication.'}
        }
        Set-ReleaseValidationStage 'backend.reconcile'
        $pending=($preflight.PSObject.Properties['pendingNotacRestarts'] -and @($preflight.pendingNotacRestarts).Count)
        if(!$journal.BackendAttempted -and $preflight.commit -eq $journal.Commit -and !$pending){Set-RoutineField $journal 'BackendVerified' $true}
        if(!$journal.PSObject.Properties['BackendVerified'] -or !$journal.BackendVerified -or $preflight.commit -ne $journal.Commit -or $pending){
            if($journal.BackendAttempted -and $preflight.commit -ceq $journal.Commit -and !$pending){
                $backendId=Get-JournalBackendId $journal
                $result=Invoke-ControlledBackend $Config 'ReconcilePreview' $backendId $journal.Commit 'none'
                Assert-CompletedBackendEvidence $result $backendId $journal.Commit
            }else{
                if(!$journal.PSObject.Properties['BackendReleaseId']){
                    Set-RoutineField $journal 'BackendReleaseId' ((Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')+'-'+[guid]::NewGuid().ToString('N').Substring(0,8))
                }
                $backendId=Get-JournalBackendId $journal
                $journal.BackendAttempted=$true
                Save-ReleaseJournal $journal $journalPath
                $result=Invoke-ControlledBackend $Config 'Deploy' $backendId $journal.Commit 'none' 'none' -CommandRecordPath (Join-Path $releaseDir 'backend-command.json')
            }
            Set-VerifiedBackendResult $journal $journalPath $result $backendId $journal.Commit
        }
        foreach($name in @('App','Marketing')){
            $directory=Join-Path $Root $Config.$name.BuildDirectory;$entry=@($journal.Sites|Where-Object Name -eq $name)
            if(!$entry.Count){
                Set-ReleaseValidationStage ('site.'+$name.ToLowerInvariant()+'.plan')
                $plan=@(Get-SitePlan $Config $Config.$name $directory (Join-Path $releaseDir ($name+'-backup')))
                $journal.Sites+=@([pscustomobject]@{Name=$name;Plan=$plan});Write-ReleaseJson $journal $journalPath;$entry=@($journal.Sites|Where-Object Name -eq $name)
            }
            if($entry.Count -ne 1){throw 'Duplicate website release state.'}
            Resume-RoutineSite $Config $entry[0] $directory $journalPath $journal
        }
        Set-ReleaseValidationStage 'public.api-health'
        if(!(Invoke-RestMethod -Uri 'https://api.battlespacex.com/health' -TimeoutSec 30).ok){throw 'Public API health failed.'}
        $notam=Get-OptionalNotamHealth -Uri 'https://api.battlespacex.com/notices?limit=1' -IntegrationRequired
        Set-RoutineField $journal 'Notam' $notam
        $journal.Complete=$true;Save-ReleaseJournal $journal $journalPath
        Write-Host ('DEPLOYMENT COMPLETE: '+$journal.Commit+'; app.stratops.space and stratops.space verified; backend healthy; NOTAM='+$notam.code)
    }catch{
        $category=if($_.Exception.Data['StratOpsCategory']){$_.Exception.Data['StratOpsCategory']}else{'validation'}
        $code=if($null -ne $_.Exception.Data['StratOpsNativeExitCode']){$_.Exception.Data['StratOpsNativeExitCode']}else{1}
        $stage=if($_.Exception.Data['StratOpsStage']){$_.Exception.Data['StratOpsStage']}else{$script:ReleaseValidationStage}
        [Console]::Error.WriteLine(('STRATOPS_DEPLOY_FAILED stage='+$stage+' category='+$category+' exit='+$code+'; retained journal will be checked on retry.'))
        if($_.Exception.Data['StratOpsSafeHint']){[Console]::Error.WriteLine([string]$_.Exception.Data['StratOpsSafeHint'])}
        if($stage -eq 'git.runtime.status'){[Console]::Error.WriteLine('Backend runtime verification failed. Do not restart services or erase the journal. If no website publication was attempted, -Marketing or -Websites is available as a separate local-build release.')}
        if($stage -eq 'routine.website-lane'){[Console]::Error.WriteLine('Finish the independent website release or reconcile the earlier backend release before replaying the full routine. Do not delete its journal.')}

        $failure=[InvalidOperationException]::new('Deployment stopped; sanitized stage already reported.');$failure.Data['StratOpsReported']=$true;throw $failure
    }finally{if($lock){$lock.Dispose()};if($pushed){Pop-Location}}
}
