function Get-VerifiedRecoveryBranchTip($Config,[string]$Commit) {
    if($Config.GitRemote -notmatch '^[a-zA-Z0-9][a-zA-Z0-9._-]*$' -or
        $Config.GitUrl -notmatch '^(https://github\.com/[^/@]+/[^/@]+(?:\.git)?|git@github\.com:[^/]+/[^/]+(?:\.git)?)$' -or
        (Invoke-ReleaseNative git @('remote','get-url',$Config.GitRemote)) -cne $Config.GitUrl){
        throw 'Recovery requires the pinned GitHub remote.'
    }
    $ref="refs/heads/$($Config.Branch)"
    $null=Invoke-ReleaseNative git @('check-ref-format',$ref)
    $remote=Invoke-ReleaseNative git @('ls-remote','--exit-code',$Config.GitRemote,$ref)
    if($remote -cnotmatch ('^([0-9a-f]{40})\s+'+[regex]::Escape($ref)+'$')){
        throw 'Recovery could not verify the pinned GitHub branch.'
    }
    $tip=$Matches[1]
    if((Invoke-ReleaseNative git @('--no-replace-objects','rev-parse','--verify',"$Commit^{commit}")) -cne $Commit){
        throw 'The reviewed revision is not available as a local Git commit.'
    }
    if($tip -cne $Commit){Assert-ReleaseSupersession $Commit $tip}
    return $tip
}

function Invoke-LocalReleaseReconciliation($Config,[string]$StateRoot,[string]$ReleaseId,[string]$ExpectedCommit,[switch]$Apply){
    Set-ReleaseValidationStage 'reconcile.local.lock'
    $access=if($Apply){[IO.FileAccess]::ReadWrite}else{[IO.FileAccess]::Read}
    $lock=[IO.File]::Open((Join-Path $StateRoot '.lock'),[IO.FileMode]::Open,$access,[IO.FileShare]::None)
    try {
        Set-ReleaseValidationStage 'reconcile.local.journal'
        $path=Join-Path $StateRoot "$ReleaseId/release.json"
        $journal=Get-Content -LiteralPath $path -Raw|ConvertFrom-Json
        $hash=(Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant()
        $latest=Read-WebsiteReleasePointer $StateRoot
        if($journal.Id -cne $ReleaseId -or $journal.Account -cne $Config.ExpectedAccountId -or
            $journal.Instance -cne $Config.InstanceId -or $journal.Complete -isnot [bool] -or $journal.Complete -or
            $journal.BackendAttempted -isnot [bool] -or @($journal.Sites).Count){
            throw 'Recovery requires an incomplete release for this target with no website publication plan.'
        }
        $proof=Read-ReleaseReconciliation $path $journal
        if($proof -and $proof.VerifiedCommit -cne $ExpectedCommit){throw 'This release already has reconciliation evidence for a different commit.'}
        if(!$latest -or [string]::CompareOrdinal($latest.Id,$ReleaseId) -lt 0){
            throw 'The existing release pointer does not support this reconciliation.'
        }
        Set-ReleaseValidationStage 'reconcile.local.ancestry'
        $sameCommit=$journal.Commit -ceq $ExpectedCommit
        $externalRevision=$false
        if(!$sameCommit){Assert-ReleaseSupersession $journal.Commit $ExpectedCommit}
        if($journal.BackendAttempted -eq $true){
            $disposition=if($sameCommit){'completed-backend'}else{'superseded-backend'}
            $backendId=Get-JournalBackendId $journal
            if($latest.Id -cne $ReleaseId -and !$proof){
                throw 'Only the pending linked backend release can be reconciled.'
            }
            if($sameCommit -and (($journal.PSObject.Properties['RequestedSites'] -and @($journal.RequestedSites).Count) -or
                ($journal.PSObject.Properties['BackendAction'] -and $journal.BackendAction -cne 'Deploy'))){
                throw 'Completion recovery only closes a Git backend release without pending website work.'
            }
        }elseif($journal.BackendAttempted -eq $false){
            $disposition=if($sameCommit){'unpublished-same-commit'}else{'superseded-unpublished'}
            $backendId=$null
            $externalRevision=Test-UnrecordedBackendPreflight $path $journal
            if($externalRevision){
                $disposition='verified-external-revision'
            }elseif(!$journal.PSObject.Properties['SourceHead'] -or $journal.SourceHead -cne $journal.Commit -or
                @($journal.PSObject.Properties|Where-Object { $_.Name -in @('BackendReleaseId','PushVerified','StageOwned','BackendVerified') -and $_.Value }).Count -or
                (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $path) 'backend-command.json'))){
                throw 'There is evidence of publication or Git mutation. The unpublished recovery path is unsafe.'
            }
        }else{throw 'Release publication state is unknown.'}
        if($proof -and $proof.Disposition -cne $disposition){throw 'The receipt disposition does not match the release state.'}
        if(($sameCommit -or $externalRevision) -and $proof){
            return [pscustomobject]@{ReleaseId=$ReleaseId;Disposition=$proof.Disposition;OriginalCommit=$journal.Commit
                ExpectedCommit=$ExpectedCommit;BackendReleaseId=$backendId;Reconciled=$true}
        }
        Set-ReleaseValidationStage 'reconcile.local.account'
        Assert-ReleaseAccount $Config
        $publishedBranchCommit=$null
        if($externalRevision){
            Set-ReleaseValidationStage 'reconcile.local.remote'
            $publishedBranchCommit=Get-VerifiedRecoveryBranchTip $Config $ExpectedCommit
        }
        Set-ReleaseValidationStage 'reconcile.local.backend'
        if($backendId){
            $backend=Invoke-ControlledBackend $Config 'ReconcilePreview' $backendId $ExpectedCommit 'none'
            if($sameCommit){Assert-CompletedBackendEvidence $backend $backendId $ExpectedCommit}
            if($backend.release -cne $backendId -or $backend.originalCommit -cne $journal.Commit -or
                $backend.journalHash -cnotmatch '^[0-9a-f]{64}$'){throw 'Backend evidence does not match the local release.'}
            if($proof -and ($backend.reconciled -ne $true -or $proof.BackendReleaseId -cne $backendId -or
                $proof.BackendJournalHash -cne $backend.journalHash)){throw 'The saved local receipt differs from the backend receipt.'}
        }else{
            $backend=Invoke-ControlledBackend $Config 'ReconcileStatus' $ReleaseId $ExpectedCommit 'none'
        }
        if($backend.commit -cne $ExpectedCommit -or $backend.processes -cne 'verified' -or
            ($externalRevision -and ($backend.ok -isnot [bool] -or !$backend.ok))){
            throw 'EC2 revision or process health differs from the reviewed state.'
        }
        $verifyPublicApi=$sameCommit -or $externalRevision
        if($verifyPublicApi){
            Assert-PublicReleaseApi
            $null=Get-OptionalNotamHealth -Uri 'https://api.battlespacex.com/notices?minLat=11&maxLat=43&minLon=23&maxLon=65&limit=1&military=all&status=live' -IntegrationRequired
        }
        if($Apply -and !$proof){
            $backendJournalHash=$null
            if($backendId){$backendJournalHash=$backend.journalHash}
            if(!$sameCommit -and $backendId -and !$backend.reconciled){
                $saved=Invoke-ControlledBackend $Config 'Reconcile' $backendId $ExpectedCommit 'none' $backend.journalHash
                if($saved.reconciled -ne $true -or $saved.release -cne $backendId -or $saved.originalCommit -cne $journal.Commit -or
                    $saved.commit -cne $ExpectedCommit -or $saved.journalHash -cne $backend.journalHash -or $saved.processes -cne 'verified'){
                    throw 'EC2 did not confirm the same backend recovery evidence.'
                }
            }
            Write-ReleaseReconciliation $path @{
                Version=1;Disposition=$disposition;ReleaseId=$ReleaseId;OriginalCommit=$journal.Commit
                VerifiedCommit=$ExpectedCommit;JournalHash=$hash;VerifiedAtUtc=[DateTime]::UtcNow.ToString('o')
                BackendReleaseId=$backendId;BackendJournalHash=$backendJournalHash;PublicApiVerified=$verifyPublicApi
                PublishedBranchCommit=$publishedBranchCommit
            }
        }
        [pscustomobject]@{ReleaseId=$ReleaseId;Disposition=$disposition;OriginalCommit=$journal.Commit
            ExpectedCommit=$ExpectedCommit;BackendReleaseId=$backendId;Reconciled=([bool]$Apply -or [bool]$proof)}
    } finally {$lock.Dispose()}
}
