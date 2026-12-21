# StratOps accounts Phase 2

The existing portal sign-in checks a BattlespaceX session and informs operational access checks. The new StratOps account path uses separate membership, challenge, and session tables with no dependency on that identity, hosted Supabase Auth, or billing. It can coexist with the established sign-in and guest paths. Signing in to StratOps does not grant operational permissions. Registration records explicit consent for account emails, and the newsletter retains its separate opt-in and database.

## Configuration

| Setting | Location and value |
| --- | --- |
| `STRATOPS_ACCOUNTS_ENABLED` | API environment. Set to `true` after the SQL and routing checks |
| `STRATOPS_ACCOUNTS_ORIGIN_KEY` | API environment and CloudFront origin custom header value. Use the same independent random 32-byte value encoded as 64 lowercase hex digits |
| `STRATOPS_ACCOUNTS_PUBLIC` | Enabled by default in development and production for both sites. Set to `false` in the build shell to hide account controls. Verification and recovery email links require the marketing build to include the account dialog |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Existing private API settings |
| `STRATOPS_NEWSLETTER_SES_ENABLED`, `STRATOPS_NEWSLETTER_SENDER_VERIFIED`, `STRATOPS_NEWSLETTER_FROM`, `STRATOPS_NEWSLETTER_SMTP_URL`, `STRATOPS_NEWSLETTER_SMTP_USER`, `STRATOPS_NEWSLETTER_SMTP_PASSWORD`, `STRATOPS_NEWSLETTER_SENDER_IDENTITY`, `STRATOPS_NEWSLETTER_MAILING_ADDRESS` | Existing private StratOps SES settings. Keep the verified `noreply@stratops.space` sender and mandatory STARTTLS on port 587 |

Keep the origin key and SMTP and Supabase credentials out of browser configuration, source control and diagnostics. The SMTP gate is shared, while `STRATOPS_NEWSLETTER_ENABLED` only controls newsletter signup. Keep current analytics tokens and other working frontend flags in the build shell.

## Same-site routing

Use `https://app.stratops.space/api/stratops/accounts/*` through the existing `/api/*` behavior and `stratops-api` origin. Keep the five existing behaviors. CloudFront forwards the prefix. The checked-in IIS rewrite strips `/api` before calling Node, so the API accepts both forms with the same checks.

For manual local testing, stop any previously running dev server with `Ctrl+C`, then run `npm run dev`. Account middleware loads at server startup, so hot reload can refresh the entry form while an old process still serves the previous API routes. When no separate local API is configured, the dev launcher uses the existing account API with in-memory fixtures. Use a synthetic address such as `operator@example.test` and a disposable password. Verification and recovery links appear in the development terminal. Restarting the development process clears the accounts. The fixture sends no email and uses no production credentials or data. Set `$env:STRATOPS_ACCOUNTS_DEV_FIXTURE='false'` before starting development to disable the fixture.

To use a separately running local membership API with disposable data, configure `STRATOPS_ACCOUNTS_DEV_API_URL` (for example, `http://127.0.0.1:8080`) and `STRATOPS_ACCOUNTS_DEV_ORIGIN_KEY` matching that local API's origin key. The development servers send membership requests only to the configured loopback API and keep the key server-side. The local forms still render when neither the fixture nor a loopback API is configured. Production verification and recovery email links continue to target the public marketing site.

- In **Behaviors → /api/* → Edit**, confirm **Redirect HTTP to HTTPS**, **Managed-CachingDisabled**, and **Managed-AllViewerExceptHostHeader**. **Allowed HTTP methods** must be **GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE**, the CloudFront choice that includes POST. Leave cached methods at GET and HEAD. Every account operation, including the session check, uses POST. Preflight uses OPTIONS with a max age of zero. The API sends `Cache-Control: no-store`. [CloudFront cache behavior settings](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DownloadDistValuesCacheBehavior.html)
- In **Origins → stratops-api → Edit**, confirm the origin domain is `api.battlespacex.com`, **Origin path** is empty, and **Protocol** is **HTTPS only** on port **443** with minimum **TLSv1.2**. Confirm the origin's certificate is valid for that hostname. Viewer HTTPS redirection and origin HTTPS are separate settings.
- Add or confirm the `X-StratOps-Account-Origin` custom header on `stratops-api` with the same private value as `STRATOPS_ACCOUNTS_ORIGIN_KEY`. CloudFront overwrites any viewer-supplied value. The API strips that shared origin header and the account cookie before unrelated handlers, while preserving other cookies for existing endpoints. Account requests still require the private header and an approved Origin. [CloudFront custom origin headers](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/add-origin-custom-headers.html)
- **Managed-AllViewerExceptHostHeader** forwards all cookies, including the host-only account cookie, to the origin. Because the cookie uses `Path=/`, use static origin policies that omit cookies, and check that CloudFront cookie logging is off. Check any real-time, WAF, IIS, and proxy logging for raw cookies, the private custom header, or account request bodies. Remove or redact those fields before activation. Express filtering happens after the origin receives the request. [Managed origin request policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-origin-request-policies.html) · [CloudFront cookie logging](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Cookies.html)

Both sites call the app hostname. Its host-only Secure, HttpOnly, SameSite=Strict cookie shares a session across the two HTTPS sites without scoping the cookie to every subdomain. Sessions expire seven days after sign-in. Each new sign-in replaces the previous session and password reset revokes it. Verification and recovery links use fragments, expire after 30 minutes and require an explicit password submission. Passwords use the existing PostgreSQL `pgcrypto` bcrypt implementation and must contain at least 12 characters and at most 72 UTF-8 bytes. [PostgreSQL password hashing functions](https://www.postgresql.org/docs/current/pgcrypto.html#PGCRYPTO-PASSWORD-HASHING)

## Manual release and verification

1. Production already has [the Phase 2 SQL](stratops-accounts-phase2.sql) and verified database permissions. Keep public signup disabled until the routing and logging checks above are complete. The [SQL fixture](stratops-accounts-phase2-test.sql) is for a disposable test database.
2. Publish the reviewed code and set the private environment values on EC2. From the existing EC2 checkout and PM2 service identity, run `git pull --ff-only` and `pm2 restart warzone-api --update-env`. The worker requires no restart.
3. With the account backend enabled, smoke-check CORS and routing without sending email:

   ```powershell
   $stratopsAccountSession = 'https://app.stratops.space/api/stratops/accounts/session'
   curl.exe -i -X OPTIONS -H 'Origin: https://stratops.space' -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type' $stratopsAccountSession
   foreach ($stratopsAccountOrigin in @('https://stratops.space', 'https://app.stratops.space')) {
       curl.exe -i -H "Origin: $stratopsAccountOrigin" -H 'Content-Type: application/json' -d '{}' $stratopsAccountSession
   }
   curl.exe -i -H 'Origin: https://stratops.space' -H 'Content-Type: application/json' -d '{}' 'https://api.battlespacex.com/api/stratops/accounts/session'
   curl.exe -i -H 'Origin: https://battlespacex.com' -H 'Content-Type: application/json' -d '{}' $stratopsAccountSession
   curl.exe -fsS 'https://app.stratops.space/api/health'
   ```

   Expect 204 on preflight and HTTP 200 with `{"member":null}` on the two approved POSTs. Check for the matching allow-origin, credentials support, and no-store. The direct-origin and foreign-origin requests should return 403. The existing health endpoint should return `{"ok":true}`. Enabled routes are reachable before building the account buttons.

4. Retain the existing analytics and newsletter values and run `npm run build`. Manually publish `public-site/` and `production/` to their existing verified targets, uploading assets before HTML. Use the current invalidation workflow, with no deployment automation changes.
5. Use **Register** in the app entry modal, or open **StratOps account** from the marketing footer or the app’s About panel. Register with a controlled email and confirm the row is unverified. Use the link to set a password. Attempt the link again and verify it is refused. Sign in on one site and check the account on the other. Verify the session cookie is scoped to `app.stratops.space`, that the response contains only the name, and that sign-out clears both views on their next open. Request a reset, use the link once, and verify the old password and old session are rejected. Check acknowledgement, guest entry and region selection. Verify that registration sends no newsletter email and creates no subscriber record.
6. To roll back, set `STRATOPS_ACCOUNTS_ENABLED=false` and restart only the API. To hide the account controls, set `$env:STRATOPS_ACCOUNTS_PUBLIC='false'` before building and republishing both sites. Preserve existing newsletter flags and records.

## Administrator reports

Use the existing owner-authorized Supabase SQL Editor with PostgreSQL administrative privileges. Membership reports and changes use private SQL. No browser-facing admin endpoint returns account records. Active means verified, unsuspended, and successfully signed in within 30 days. A pending registration remains unverified until password setup succeeds.

```sql
select count(*) as total,
       count(*) filter (where verified_at is not null) as verified,
       count(*) filter (where verified_at is null) as unverified,
       count(*) filter (where active) as active,
       count(*) filter (where not active) as inactive
from public.stratops_member_admin;

select (created_at at time zone 'UTC')::date as utc_date, count(*) as registrations
from public.stratops_member_admin group by 1 order by 1 desc;

select id, email, display_name, created_at, verified_at, last_sign_in_at, suspended_at, newsletter_status
from public.stratops_member_admin order by created_at desc limit 50;
```

To suspend a confirmed target, set `suspended_at=now()` by its UUID and delete that member’s rows in `stratops_member_sessions` and `stratops_member_challenges` in the same transaction. Set `suspended_at=null` by UUID to restore sign-in. After reviewing the matching UUID and email and confirming deletion is intended, deleting that membership by UUID cascades to its sessions and challenges. Subscriber consent records are independent. Record administrative decisions in your existing restricted change records.

```sql
select relname, relrowsecurity,
       has_table_privilege('anon', oid, 'SELECT') as anonymous_read,
       has_table_privilege('authenticated', oid, 'SELECT') as shared_auth_read,
       has_table_privilege('service_role', oid, 'SELECT') as service_role_direct_read
from pg_class
where relnamespace = 'public'::regnamespace and relname in
  ('stratops_members','stratops_member_sessions','stratops_member_challenges','stratops_member_admin');

select proname, has_function_privilege('anon', oid, 'EXECUTE') as anonymous_execute,
       has_function_privilege('authenticated', oid, 'EXECUTE') as shared_auth_execute,
       has_function_privilege('service_role', oid, 'EXECUTE') as api_execute
from pg_proc
where pronamespace = 'public'::regnamespace and proname in
  ('stratops_member_request','stratops_member_redeem','stratops_member_login','stratops_member_session');
```

All direct reads above should be false for those roles. RLS should be enabled on all three tables. The execute matrix should be false, false, true. Test that email, password hashes and reports cannot be selected using public Supabase keys or shared Auth identities.

## Cost and capacity

The same database budget row serializes email reservations. Newsletter remains at 10 per UTC day and 100 per UTC month. Verification and recovery together have another 10 per UTC day and 100 per UTC month. The combined application limit is **20 attempts per day and 200 per month**, including failed deliveries. Base SES send charges for 200 accepted messages are about **USD $0.02 à la carte** or **USD $0.032 on Essentials**, below the USD $5 email budget. The reservation limits cover this application’s email operations. AWS account charges, data transfer, and messages sent elsewhere are outside their scope. Check existing CloudFront, EC2 and Supabase usage before activation. [Amazon SES pricing](https://aws.amazon.com/ses/pricing/)

Pending records and expired credentials do not trigger background activity. The account list is capped at 3,000 memberships. The API bounds request rates and concurrent work. The frontend checks the session only when the account dialog opens. The owner can review stale pending records via private SQL as part of existing maintenance.
