# StratOps platform entry gateway

The [root Entry Gateway cutover runbook](stratops-entry-root-cutover.md) describes the current implementation and production procedure. The original API-based entry steps below are retained for rollback and migration reference.

For routine desktop S3 uploads, use the [S3-backed entry publication runbook](stratops-s3-entry-publication.md) after completing its one-time migration. In S3 mode the gateway reads the protected build object from the existing app bucket, and future frontend updates do not require a separate EC2 document copy.

The four marketing launch placements use one desktop navigation handler. It submits a form to the app in a new tab. The API checks the exact marketing Origin, browser navigation metadata when present, and a private CloudFront origin header. It sends a 60-second signed launch cookie and exchanges it once through the existing Supabase database for a signed entry cookie. Both cookies are host-only, Secure, HttpOnly and SameSite=Strict. The URL carries no credentials.

The operational document is served at `https://app.stratops.space/api/stratops/entry/document`. It uses the existing uncached API behavior and serves the regular app build only after a server-side session and mobile check. The Default viewer-request function redirects old entry URLs to the document if an entry cookie is present and to marketing otherwise. Cookie presence at the edge merely selects the redirect. The API verifies the cookie on every document request. A refresh of the canonical URL goes straight to the API. The poster and report tools use their existing routes. The guest and membership sessions remain independent of the entry cookie.

The marketing site is public. Any eligible visitor can launch, and an automated HTTP client can imitate public browser headers. The gateway controls normal browser entry. Existing APIs retain their own authorization. The device check uses User-Agent and the mobile client hint, with the 980px marketing breakpoint covering narrow browsers. Desktop-mode tablets can evade device classification.

The HMAC covers token purpose, expiry and a random nonce. Launch and entry signatures are purpose-separated, duplicate cookies are rejected, and the database serializes nonce consumption across API instances. The API checks session expiry on every document request. Changes to the session duration apply to newly issued sessions. Rotating the signing key revokes existing sessions. Launch and exchange redirects use fixed destinations, while legacy alias query parameters are encoded and stay on the fixed document path. Keep EC2 and PostgreSQL clocks synchronized because both verify the 60-second window.

## Private API settings

Set these only in the existing EC2 `apps/api/.env.production`, under `NODE_ENV=production`. Keep the current `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

| Variable | Required release value |
| --- | --- |
| `STRATOPS_ENTRY_ENABLED` | `true` when activating the gateway |
| `STRATOPS_ENTRY_ORIGIN_KEY` | 32 random bytes encoded as 64 lowercase hex digits. Use the same value for the `X-StratOps-Entry-Origin` CloudFront origin header |
| `STRATOPS_ENTRY_SIGNING_KEY` | A different 32-byte lowercase hexadecimal key. Keep it on the API only |
| `STRATOPS_ENTRY_DOCUMENT` | Absolute path to the privately installed app build's `pages/index.html`, for example `C:/ProgramData/StratOpsDeploy/entry/index.html` |
| `STRATOPS_ENTRY_SESSION_SECONDS` | `28800` for eight hours. Accepted range is 300 to 86400 |
| `STRATOPS_ENTRY_MOBILE_ALLOWED` | `false` for this release. For a future mobile release, set this to `true` and lift the matching marketing CSS and click restrictions together |

Generate each key independently with `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"` in a private terminal. Keep keys, cookies, and response Set-Cookie fields out of logs and screenshots. Rotating the signing key invalidates outstanding launches and entry sessions.

## Pre-release validation

**Release hold.** Record a passing interactive browser run and a complete read-only origin inventory before scheduling production changes. The local HTTPS preview exercises the compiled documents, the redirect function and the API middleware. It uses a disposable in-memory nonce store. AWS CLI inventory was blocked by the workspace proxy. The public site check found the operational document on the app apex before rollout and showed the retired `stratops.battlespacex.com` apex redirecting there. It did not establish the behavior of deep links, the S3 endpoints or the distribution hostname. The five behavior patterns below are from the supplied production configuration and require operator verification in the AWS account.

### Interactive browser on a workstation

Start the loopback preview from the reviewed checkout. The argument is the directory containing both `production/` and `public-site/`. Port 443 must be available. The preview binds to `127.0.0.1` only and prints Chromium arguments limited to the two hosts and the preview certificate. Run Chrome or Edge with those arguments in a fresh temporary profile using `--user-data-dir`. Use a regular desktop browser if headless launch is blocked. No DNS or certificate-store changes are needed.

```powershell
node scripts/preview-stratops-entry.cjs .generated/stratops-entry-verify
```

1. Open `https://app.stratops.space/` and `/api/stratops/entry/document` before launch. Both should return to marketing. From marketing at 1280px, click each Enter StratOps placement. Inspect the network chain in the new tab and confirm POST followed by two 303s and a document 200. Reload the final URL and open it in a fresh profile to compare the two outcomes.
2. In an admitted tab, select **Operational Capabilities** and **Rules of Engagement**. Verify each tab selects its corresponding pane. Verify **Enter** is disabled until checking the acknowledgement, then enter as a guest, choose a region and confirm. Check the selected region, that the Cesium canvas is present, and that the transition issues no new document request.
3. In a separate fresh profile, launch again and click **Sign In**. Check that the login form and Back control work and that acknowledgement gates submission. Use the production checklist after approved cutover for actual credential acceptance and region selection as a signed-in user. The loopback preview provides the entry endpoints and static assets. It does not supply an identity-service fixture or simulate successful authentication. Keep real credentials out of preview builds.
4. Repeat at 980px and 981px to check the marketing boundary. Use DevTools mobile device emulation with a mobile User-Agent or client hint, then open the root, a legacy alias and the bookmarked canonical URL, first clean and then with a desktop entry cookie. Confirm the redirect to marketing and hidden launch controls. A narrow desktop viewport alone is only used by the marketing UI. Server-side URL checks use device headers.
5. For expiry, keep the preview tab open for five minutes and then reload. Confirm return to marketing. Stop the preview and close its dedicated browser profile after testing.

### Read-only production inventory

Capture the distribution hostname, behavior order, rewrite associations and every origin that serves app files. The CLI query omits custom-header values. Review private configuration snapshots in the AWS console and keep them out of the repository.

```powershell
$entryProfile = 'stratops-deploy'
$entryApp = 'E2EFV9935XX3MV'
$entryBucket = 'warzone.battlespacex.com'
aws sts get-caller-identity --profile $entryProfile
aws cloudfront list-distributions --profile $entryProfile --query 'DistributionList.Items[].{Id:Id,Host:DomainName,Aliases:Aliases.Items,Origins:Origins.Items[].DomainName}'
aws cloudfront get-distribution --profile $entryProfile --id $entryApp --query 'Distribution.{Host:DomainName,Status:Status,Root:DistributionConfig.DefaultRootObject,Errors:DistributionConfig.CustomErrorResponses.Items,Default:DistributionConfig.DefaultCacheBehavior,Behaviors:DistributionConfig.CacheBehaviors.Items,Origins:DistributionConfig.Origins.Items[].{Id:Id,Host:DomainName,Path:OriginPath,Protocol:CustomOriginConfig.OriginProtocolPolicy,OAC:OriginAccessControlId}}'
aws s3api get-bucket-location --profile $entryProfile --bucket $entryBucket
aws s3api get-bucket-website --profile $entryProfile --bucket $entryBucket
aws s3api get-public-access-block --profile $entryProfile --bucket $entryBucket
aws s3api list-objects-v2 --profile $entryProfile --bucket $entryBucket --query "Contents[?ends_with(Key, '.html')].Key"
```

| Surface | Check before cutover and expected result after cutover |
| --- | --- |
| App apex and Default aliases | Inventory `/`, `/index.html`, `/pages/`, `/pages/index.html`, `/intro.html`, `/pages/intro.html`, `/warzone/`, `/warzone/index.html`, `/warzone/pages/index.html` and effective rewrite destinations. Unauthenticated requests redirect to marketing. Follow redirects and compare the final document, including on routes rewritten after behavior selection. |
| CloudFront distribution hostname and other distributions | Check the assigned `.cloudfront.net` hostname and any distribution targeting the same bucket or IIS binding. Check custom error document paths and service workers. A clean client must not receive the operational document. |
| S3 REST and website origins | Test regional virtual-hosted and path-style REST URLs and the actual website endpoint if enabled. Inspect alternate keys and retained versions. After cutover, formerly public operational keys must deny access through those paths. Public assets, poster and reports retain their existing permissions. |
| Legacy hostnames and IIS | Check apex and deep links on `stratops.battlespacex.com`, `www.battlespacex.com/warzone/`, and every portal binding/distribution discovered above. Also check any public EC2/Node frontage; the repo's frontend server serves `/warzone/` and static `pages/index.html`. Verify the retired StratOps staging DNS name no longer resolves to a live app. Verify that any preview that serves the same production app build is access-controlled, or redirects to marketing. The API origin must reject the document request without the private CloudFront header. |

Use GET as well as HEAD for the final checks. A status code alone cannot distinguish the operational document from a generic page or custom error document. The compiled build contains the operational shell in `pages/index.html`. The similarly named markers in `partials/popups.html` are a markup partial and do not boot the operational application.

## Release order

1. Inspect the production distributions and origins in the AWS console. Confirm app distribution `E2EFV9935XX3MV`, marketing distribution `E1HY8OWJLXYV4T`, and the configured artifact buckets against [release targets](../../scripts/release/targets.json). Save the app distribution configuration, Default viewer-request function, S3 access policy, and current app and marketing HTML for rollback. Inventory S3 REST and website addresses, extra CDN distributions, IIS bindings, legacy aliases and any public preview that serves the operational HTML. Confirm that no service worker or custom error response serves an old operational document.
2. Apply [the additive SQL](stratops-entry-gateway.sql) in the existing production project using **SQL Editor → New query**. Run the entire file in one transaction and verify that RLS is on, `service_role` can execute the function, and `anon` and `authenticated` cannot. The function deletes expired rows on the next valid exchange before counting the capped table. During idle periods at most 240 rows persist. Normal PostgreSQL autovacuum handles dead tuples. At capacity, exchange fails closed.
3. Set the private environment variables listed above with `STRATOPS_ENTRY_ENABLED=false`. Install the reviewed API revision on the existing EC2 checkout and restart only `warzone-api` with the current PM2 service identity. Leave the IIS rewrite in place, including stripping `/api/` before proxying. Verify IIS and ARR do not cache or rewrite the gateway responses. Use the exact approved commit SHA. Stop if the EC2 checkout has unrelated changes or a different revision after the fast-forward.

   ```powershell
   Set-Location 'C:\websites\warzone-worker\warzone'
   git status --short
   $entryCommit = Read-Host 'Reviewed 40-character commit SHA'
   if ($entryCommit -notmatch '^[0-9a-f]{40}$') { throw 'Use the reviewed commit SHA.' }
   git fetch origin
   if ($LASTEXITCODE -ne 0) { throw 'Fetch failed.' }
   git merge --ff-only $entryCommit
   if ($LASTEXITCODE -ne 0 -or (git rev-parse HEAD) -ne $entryCommit) { throw 'API revision does not match the approved release.' }
   node --check apps/api/src/routes.stratops-entry.js
   pm2 restart warzone-api --update-env
   ```

4. Build both sites with `npm run build` from that revision, retaining release settings for accounts, newsletter, analytics and operational providers. Stage app and marketing assets with the publication procedure below. Securely transfer the matching `production/pages/index.html` to a temporary file in the private EC2 document directory, verify its SHA256 against the build, then rename it to `index.html`. Keep that directory outside IIS web roots, readable by the API identity. Update this private document on every subsequent app release, after uploading its referenced assets. Preserve independent poster and report publication.
5. On the app distribution's existing `stratops-api` origin, add the private `X-StratOps-Entry-Origin` custom header. Keep its existing account header. Verify origin `api.battlespacex.com`, empty origin path, HTTPS-only on 443 and minimum TLS 1.2. On existing `/api/*`, keep `Managed-CachingDisabled` (all TTLs zero), `Managed-AllViewerExceptHostHeader`, and HTTP-to-HTTPS redirection. Confirm allowed methods include POST, GET and HEAD. Disable raw Cookie, Set-Cookie, origin-key and body logging through CloudFront, IIS, ARR and any agent or WAF already in use. Express strips entry credentials before unrelated handlers. The managed policy forwards them to the origin before Express runs. Wait for **Deployed**, set `STRATOPS_ENTRY_ENABLED=true` and repeat the PM2 restart. Before switching Default, verify a cookieless request to the app document returns 303 and a direct-origin request returns 403. [CloudFront managed cache policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-cache-policies.html) · [Managed origin request policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-origin-request-policies.html) · [Origin custom headers](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/add-origin-custom-headers.html)
6. On the existing Default behavior, publish [the viewer-request function](stratops-entry-cloudfront.js) with JavaScript runtime 2.0. If a viewer-request function is already attached, integrate this guard before any rewrite to entry HTML and preserve its remaining logic. Retest rewritten aliases from that logic. Keep all five behavior patterns and the existing static cache policies. Verify that desktop entry aliases reach this viewer-request function and that any legacy custom error response cannot serve the operational document. Confirm the marketing response policy permits a form POST to `https://app.stratops.space` and retains the Origin on cross-origin same-site navigation. A CSP `form-action` limited to self or a `Referrer-Policy` causing a null form Origin must be corrected before activation. Keep the marketing apex as the canonical launch hostname. [Function associations](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/associate-function.html)
7. Close the backing-document bypasses. In the app S3 bucket, apply an explicit `Deny` for `s3:GetObject` and `s3:GetObjectVersion` to `Principal: "*"` for the inventoried old operational HTML keys, including `pages/index.html`, any root `index.html`, `warzone/index.html`, any `intro.html` copy, and any distinct entry keys revealed by existing rewrites. Use the exact object resource ARNs. Keep all asset, poster and report permissions. This retains the deny even if a later release re-uploads an old entry key. Close any public IIS/EC2/legacy entry route which serves the document separately. Public legacy aliases may redirect to marketing. Private previews can continue behind their existing access controls. Invalidate any operational HTML previously cached in the app distribution or other affected distributions, within the plan allowance. Wait until the function, deny policy, and invalidations are effective and run the checks below. If a bypass cannot be closed, hold the release.

   ```powershell
   $stratopsEntryInvalidation = aws cloudfront create-invalidation --profile stratops-deploy --distribution-id E2EFV9935XX3MV --paths '/' '/index.html' '/pages/index.html' '/intro.html' '/pages/intro.html' '/warzone*' --query 'Invalidation.Id' --output text
   aws cloudfront wait invalidation-completed --profile stratops-deploy --distribution-id E2EFV9935XX3MV --id $stratopsEntryInvalidation
   ```

8. Publish the independent marketing HTML last using the commands below. Invalidate marketing entry pages only if stale HTML is still served. Keep both generations of hashed assets for rollback. Run the browser smoke tests from the apex. Coordinate steps 6–8 in the same release window because an old marketing bundle still points directly to the portal.

### Publish reviewed artifacts

Run this from the release build root after confirming the target account, buckets, and paths in step 1. Use `-DryRun` for the initial plan. Omitting it writes to AWS and requires release approval. The app's operational HTML is installed on EC2 in step 4 and excluded from the app HTML upload below.

```powershell
function Sync-StratOpsEntryRelease([switch]$DryRun, [switch]$MarketingHtml) {
    $appTarget = 's3://warzone.battlespacex.com'
    $marketingTarget = 's3://stratops-space-marketing'
    $immutable = 'public, max-age=31536000, immutable'
    $short = 'public, max-age=300'
    $html = 'no-cache, no-store, must-revalidate'
    function Invoke-EntryS3 {
        $options = @('--profile', 'stratops-deploy', '--only-show-errors')
        if ($DryRun) { $options += '--dryrun'; $options = $options | Where-Object { $_ -ne '--only-show-errors' } }
        aws s3 sync @args @options
        if ($LASTEXITCODE -ne 0) { throw 'StratOps artifact sync failed.' }
    }
    if ($MarketingHtml) {
        Invoke-EntryS3 'public-site/' "$marketingTarget/" '--exclude' '*' '--include' '*.html' '--content-type' 'text/html; charset=utf-8' '--cache-control' $html
        return
    }
    $cesiumPath = (Get-Content production/cesium-assets.json -Raw | ConvertFrom-Json).baseUrl
    if ($cesiumPath -notmatch '^/assets/cesium/releases/[a-zA-Z0-9.\-]+$') { throw 'Unexpected Cesium release path.' }
    Invoke-EntryS3 "production$cesiumPath/" "$appTarget$cesiumPath/" '--cache-control' $immutable
    foreach ($type in @('css', 'js')) {
        Invoke-EntryS3 "production/assets/$type/" "$appTarget/assets/$type/" '--cache-control' $immutable
    }
    Invoke-EntryS3 'production/assets/' "$appTarget/assets/" '--exclude' 'cesium/*' '--exclude' 'css/*' '--exclude' 'js/*' '--cache-control' $short
    Invoke-EntryS3 'production/' "$appTarget/" '--exclude' 'assets/*' '--exclude' '*.html' '--cache-control' $short
    Invoke-EntryS3 'production/' "$appTarget/" '--exclude' '*' '--include' '*.html' '--exclude' 'assets/*' '--exclude' 'index.html' '--exclude' 'intro.html' '--exclude' 'pages/index.html' '--exclude' 'pages/intro.html' '--exclude' 'warzone/*' '--content-type' 'text/html; charset=utf-8' '--cache-control' $html
    Invoke-EntryS3 'public-site/' "$marketingTarget/" '--exclude' '*.html' '--cache-control' $short
}

Sync-StratOpsEntryRelease -DryRun
Sync-StratOpsEntryRelease -MarketingHtml -DryRun
# After approval, stage artifacts before changing Default.
Sync-StratOpsEntryRelease
# At step 8, publish the already-staged marketing frontend.
Sync-StratOpsEntryRelease -MarketingHtml
```

## Smoke tests and rollback

Run these checks with a fresh client after activation. Expect marketing redirects on the first three requests, 403 from the direct API origin and foreign-Origin launch, and HTTP 200 from health.

```powershell
$stratopsEntryBase = 'https://app.stratops.space'
curl.exe -sS -I "$stratopsEntryBase/"
curl.exe -sS -I "$stratopsEntryBase/pages/index.html"
curl.exe -sS -I "$stratopsEntryBase/api/stratops/entry/document"
curl.exe -sS -I 'https://api.battlespacex.com/api/stratops/entry/document'
curl.exe -sS -o NUL -w "%{http_code}\n" -X POST -H 'Origin: https://example.org' "$stratopsEntryBase/api/stratops/entry/launch"
curl.exe -fsS "$stratopsEntryBase/api/health"
```

- From a clean browser, open the app root, old aliases and canonical document URL. Confirm return to marketing and no operational HTML or initialization. Repeat after an authorized session warms the document and using a separate clean browser. Inspect the canonical document for `Cache-Control: private, no-store, max-age=0` on both outcomes and no cache hits. Verify direct requests to the API hostname and known alternate origins cannot retrieve operational HTML. Keep the edge and API verification separate. The CloudFront console function test covers routing logic, and live HTTP requests verify cache policies and origins.
- At a desktop viewport, activate each marketing placement. Confirm one new tab with no opener, a launch POST from the apex, and two 303 responses leading to the document, with credentials confined to HttpOnly cookies. In that tab refresh and verify that the Operational Capabilities and Rules of Engagement flow appears as usual. Exercise acknowledgement, guest region selection, existing sign-in, globe initialization, aircraft, naval, orbital and conflict layers. Check the console and the account and newsletter session endpoints. Confirm an expired or deleted entry cookie yields marketing on refresh. Verify a launch replay or modified launch cookie cannot create another entry session.
- At 980px and below, confirm the marketing launch controls stay hidden with no confirmation popup. On a recognized mobile device, open the app directly both with and without an entry session and confirm a return to marketing without a loop.
- Compare one known-good object or route for every behavior against the recorded baseline.

  | Behavior | Probe |
  | --- | --- |
  | `/events/intel-feed/media/*` | An existing approved feed image still returns its expected media type and bytes. |
  | `/api/*` | Health stays 200. Account/session responses remain uncached. A successful authorized document GET is followed by the same cache-key URL in a fresh profile, which must return 303 without operational HTML. Repeat at a second location when possible and check IIS/ARR as well as CloudFront. |
  | `/poster*` | Poster loads directly with its normal JS, CSS and export controls. |
  | `/assets/cesium/*` | Use a worker URL from `cesium-assets.json`. Check 200, JavaScript type, expected cache headers and a successful second load. |
  | Default | Check an existing statically cached asset and a standalone report URL, then repeat the clean and admitted legacy entry tests. |

- **Emergency pause, with the gate retained.** Set `STRATOPS_ENTRY_ENABLED=false` and run `pm2 restart warzone-api --update-env` from the existing service identity. Keep the Default function and S3 deny in place. Confirm that the document endpoint fails closed and that API health and non-entry routes still work.
- **Approved rollback to the previous public entry.** Restore the previous S3 entry HTML and marketing HTML from the snapshots using their recorded metadata while the Default guard is still active. Restore the prior bucket policy and Default viewer-request association in the same window. Wait for **Deployed**, invalidate affected HTML on both distributions as needed, and verify the prior entry flow. Then disable the gateway, restart only `warzone-api`, and remove only `X-StratOps-Entry-Origin`. Leave the additive database objects inert. Restoring previous access policies reopens the previous public entry by design.

No new paid resources or email sends are required. AWS currently lists the flat-rate Free plan at $0 with 1 million requests and 100 GB of monthly data transfer. The included Function runs on Default viewer requests including cache hits. Uncached launch, exchange and document requests add EC2/IIS/Node work. Each exchange that reaches storage makes one RPC on the existing Supabase project. The nonce table is small, but repeated traffic still uses CPU, WAL, egress and autovacuum. Verify utilization and disk/bandwidth headroom in the actual project. Supabase currently lists 500 MB database size and 5 GB egress on Free. Keep the existing spend cap unchanged. The new gateway provides no AWS-wide spending cap. Check allowance headroom, S3 requests and retained versions, and invalidation allowances for both distributions before activation. Hold the release if it requires paid capacity, logging, or a plan change. [AWS CloudFront pricing](https://aws.amazon.com/cloudfront/pricing/) · [CloudFront flat-rate plan allowances](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html) · [Supabase pricing](https://supabase.com/pricing)
