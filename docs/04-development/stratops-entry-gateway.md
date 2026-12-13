# StratOps platform entry gateway

The four marketing launch placements use one desktop navigation handler. It submits a form to the app in a new tab. The API checks the exact marketing Origin, browser navigation metadata when present, and a private CloudFront origin header. It sends a 60-second signed launch cookie and exchanges it once through the existing Supabase database for a signed entry cookie. Both cookies are host-only, Secure, HttpOnly and SameSite=Strict. The URL carries no credentials.

The operational document is served at `https://app.stratops.space/api/stratops/entry/document`. It uses the existing uncached API behavior and serves the regular app build only after a server-side session and mobile check. The Default viewer-request function redirects old entry URLs to the document if an entry cookie is present and to marketing otherwise. Cookie presence at the edge merely selects the redirect. The API verifies the cookie on every document request. A refresh of the canonical URL goes straight to the API. The poster and report tools use their existing routes. The guest and membership sessions remain independent of the entry cookie.

The marketing site is public. Any eligible visitor can launch, and an automated HTTP client can imitate public browser headers. The gateway controls normal browser entry. Existing APIs retain their own authorization. The device check uses User-Agent and the mobile client hint, with the 980px marketing breakpoint covering narrow browsers. Desktop-mode tablets can evade device classification.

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

## Release order

1. Inspect the production distributions and origins in the AWS console. Confirm app distribution `E2EFV9935XX3MV`, marketing distribution `E1HY8OWJLXYV4T`, and the configured artifact buckets against [release targets](../../scripts/release/targets.json). Save the app distribution configuration, Default viewer-request function, S3 access policy, and current app and marketing HTML for rollback. Inventory S3 REST and website addresses, extra CDN distributions, IIS bindings, legacy aliases and any public preview that serves the operational HTML. Confirm that no service worker or custom error response serves an old operational document.
2. Apply [the additive SQL](stratops-entry-gateway.sql) through the existing Supabase administrator workflow. Only `service_role` can call the nonce function. The table is denied to API roles directly. The function holds at most 240 unexpired consumed tokens and removes expired rows on the next valid exchange. At capacity, launch exchange fails closed.
3. Build both sites from the reviewed release with `npm run build`. Preserve the current frontend settings for accounts, newsletter, analytics and operational providers. Publish app assets to the existing app bucket first with their existing cache metadata. Copy the matching `production/pages/index.html` to the private EC2 path in the table. Keep that directory outside IIS web roots, with read access for the API process. Replace the file from the same build whenever the app is released, after its hashed assets are published. Publish poster and report artifacts normally.
4. On the existing EC2 API checkout, install the reviewed API files. Use the current PM2 service identity. Leave IIS URL Rewrite rules in place, including the rule that strips `/api/` before proxying to Node. Verify IIS and ARR output caching do not cache or rewrite the gateway responses.

   ```powershell
   Set-Location 'C:\websites\warzone-worker\warzone'
   git pull --ff-only
   node --check apps/api/src/routes.stratops-entry.js
   pm2 restart warzone-api --update-env
   ```

5. On the app distribution's existing `stratops-api` origin, add the private `X-StratOps-Entry-Origin` custom header. Keep its existing account header. Verify origin `api.battlespacex.com`, empty origin path, HTTPS-only on 443 and minimum TLS 1.2. On existing `/api/*`, keep `Managed-CachingDisabled`, `Managed-AllViewerExceptHostHeader`, and HTTP-to-HTTPS redirection. Confirm allowed methods include POST, GET and HEAD. Disable raw Cookie, Set-Cookie, origin-key and body logging through CloudFront, IIS, ARR and any agent or WAF already in use. Express strips entry credentials before unrelated handlers. The managed policy forwards them to the origin before Express runs. [CloudFront managed cache policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-cache-policies.html) · [Managed origin request policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-origin-request-policies.html) · [Origin custom headers](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/add-origin-custom-headers.html)
6. On the existing Default behavior, publish [the viewer-request function](stratops-entry-cloudfront.js) with JavaScript runtime 2.0. If a viewer-request function is already attached, integrate this guard before any rewrite to entry HTML and preserve its remaining logic. Retest rewritten aliases from that logic. Keep all five behavior patterns and the existing static cache policies. Verify that desktop entry aliases reach this viewer-request function and that any legacy custom error response cannot serve the operational document. Confirm the marketing response policy permits a form POST to `https://app.stratops.space` and retains the Origin on cross-origin same-site navigation. A CSP `form-action` limited to self or a `Referrer-Policy` causing a null form Origin must be corrected before activation. Keep the marketing apex as the canonical launch hostname. [Function associations](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/associate-function.html)
7. Close the backing-document bypasses. In the app S3 bucket, apply an explicit `Deny` for `s3:GetObject` and `s3:GetObjectVersion` to `Principal: "*"` for the inventoried old operational HTML keys, including `pages/index.html`, any root `index.html`, `warzone/index.html`, any `intro.html` copy, and any distinct entry keys revealed by existing rewrites. Use the exact object resource ARNs. Keep all asset, poster and report permissions. This retains the deny even if a later release re-uploads an old entry key. Close any public IIS/EC2/legacy entry route which serves the document separately. Public legacy aliases may redirect to marketing. Private previews can continue behind their existing access controls. Invalidate any operational HTML previously cached in the app distribution or other affected distributions, within the plan allowance. Wait until the function, deny policy, and invalidations are effective and run the checks below. If a bypass cannot be closed, hold the release.

   ```powershell
   $stratopsEntryInvalidation = aws cloudfront create-invalidation --profile stratops-deploy --distribution-id E2EFV9935XX3MV --paths '/' '/index.html' '/pages/index.html' '/intro.html' '/pages/intro.html' '/warzone*' --query 'Invalidation.Id' --output text
   aws cloudfront wait invalidation-completed --profile stratops-deploy --distribution-id E2EFV9935XX3MV --id $stratopsEntryInvalidation
   ```

8. Publish the independent `public-site/` build to the verified marketing bucket, assets first and HTML last, using the current asset metadata and invalidation workflow. Run the browser smoke tests from the apex. Coordinate steps 6–8 in the same release window because an old marketing bundle still points directly to the portal.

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
- For rollback to the previous public entry, restore old marketing files/assets, the app's previous Default viewer-request association and S3 entry-key access, then invalidate the affected HTML. Until the coordinated rollback is verified, keep the gateway active. Then set `STRATOPS_ENTRY_ENABLED=false` and restart only `warzone-api` under the existing service identity. Remove the gateway origin header once the old flow is confirmed. The additive database objects can remain inert. For an emergency pause that keeps protection, disable the API while retaining the edge guard and S3 denial. The document endpoint then fails closed.

No new paid resources or email sends are required. The CloudFront Function is included on the existing Free plan and consumes a viewer-request invocation for Default requests. The API handles one additional document request per open or refresh. Each valid exchange attempts one RPC against the existing Supabase project, whose compute and API usage still count against its existing limits. The database cap bounds retained rows and successful exchanges for live launch tokens. It does not cap total API request volume or the rest of the AWS account. Check current plan headroom and invalidation allowance before activation. [CloudFront Free plan features and allowances](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html)
