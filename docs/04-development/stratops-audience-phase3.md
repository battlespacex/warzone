# StratOps membership, Entry Gateway and audience administration release

The private dashboard is at `https://app.stratops.space/api/stratops/audience-admin/`. Sign in through the existing operational entry flow with an approved StratOps member account, then open the dashboard on the same hostname. Each dashboard asset and action checks the existing account-origin header and the database allowlist against the current, verified, unsuspended member session. Actions also require the exact application Origin and a JSON POST. The dashboard requires the existing app distribution's uncached API behavior.

## SQL and administrator provisioning

The production Phase 1, Phase 2 and Phase 3 migrations are already applied. Activation uses the existing tables and RPC. In the private SQL editor of the production Supabase project used by `warzone-api`, an authorized DBA first looks up the existing StratOps account by its normalized verified email. Confirm the account owner independently and check that the query returns exactly one row with `verified_at` populated and `suspended_at` empty.

```sql
select id, verified_at, suspended_at
from public.stratops_members
where email = lower(btrim('<your-existing-StratOps-email>'));
```

Substitute the returned member UUID and the same email in the grant below. The first grant returns one ID. If a repeated grant returns zero rows, check for that exact UUID in `public.stratops_audience_administrators` and confirm the account remains eligible. Only an authorized database owner manages administrator roles. Access is checked on every dashboard request, so removing the exact allowlist row takes effect for the next request.

```sql
insert into public.stratops_audience_administrators(member_id)
select id from public.stratops_members
where id = '<approved-member-uuid>'::uuid
  and email = lower(btrim('<your-existing-StratOps-email>'))
  and verified_at is not null
  and suspended_at is null
on conflict do nothing
returning member_id;
```

## Configuration

| Name | Purpose |
| --- | --- |
| `STRATOPS_AUDIENCE_ADMIN_ENABLED` | API dashboard switch. Defaults off and requires `STRATOPS_ACCOUNTS_ENABLED=true`. |
| `STRATOPS_AUDIENCE_TEST_RECIPIENT` | Leave empty on activation to disable test delivery. A future test requires a separately approved mailbox. |
| `STRATOPS_AUDIENCE_CAMPAIGNS_ENABLED` | Separately authorizes campaign approval and sending. Defaults off. |
| `STRATOPS_AUDIENCE_COMPLIANCE_VERIFIED` | Set to `true` only after the sender, valid public mailing address, working contact and unsubscribe process have been verified for the applicable recipients and jurisdictions. |
| `STRATOPS_AUDIENCE_ADDRESS_FREE_CONFIRMATION_RESENDS` | Defaults off. Set to `true` only where the branded, noncommercial confirmation resend can omit a mailing address for all applicable recipients and jurisdictions. Applies to **Send Subscription Confirmation** for a pending signup with recorded recipient-request consent. The **Subscribe** action and campaigns still require mailing details. |
| `STRATOPS_ADMIN_WORKER_PORT` | On the API, set this to the existing worker's local HTTP port for the Sources view. On the worker, the existing `STRATOPS_LOCAL_HEALTH_DIAGNOSTICS=true` setting must be enabled. The API reads the existing endpoint at `127.0.0.1` only. |

Reuse `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, `STRATOPS_ACCOUNTS_ORIGIN_KEY`, the existing `STRATOPS_NEWSLETTER_SES_ENABLED`, `STRATOPS_NEWSLETTER_SENDER_VERIFIED`, `STRATOPS_NEWSLETTER_FROM`, `STRATOPS_NEWSLETTER_SMTP_URL`, `STRATOPS_NEWSLETTER_SMTP_USER`, `STRATOPS_NEWSLETTER_SMTP_PASSWORD`, `STRATOPS_NEWSLETTER_SENDER_IDENTITY`, `STRATOPS_NEWSLETTER_MAILING_ADDRESS` and `STRATOPS_NEWSLETTER_TOKEN_KEY`. See the [account settings](stratops-accounts-phase2.md), [newsletter and analytics settings](stratops-audience-phase1.md) and [gateway settings](stratops-entry-gateway.md). Use a valid business mailing address authorized for public disclosure. Keep production values in the existing private API environment and existing CloudFront origin configuration. Keep admin flags off through the backend install. Manage the API environment separately through the approved PM2 service identity. The existing release script disables automated environment patches. [CRTC commercial email requirements](https://crtc.gc.ca/eng/com500/faq500.htm) · [FTC CAN-SPAM compliance guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)

## Release sequence

The dashboard is served by the API, including its private JavaScript and CSS. Phase 3 does not require a frontend build or upload. Keep the existing S3-backed entry workflow and public assets. The dashboard email renderer uses the reviewed template sources in `dev/marketing/email-tools/templates` and the existing public marketing email images.

1. Verify the production Supabase project is the one configured for the running API. Use the provisioning SQL above for the existing verified account. The following optional read-only check confirms the deployed objects.

   ```sql
   select to_regclass('public.stratops_members') as members,
          to_regclass('public.stratops_member_sessions') as sessions,
          to_regclass('public.stratops_newsletter_subscribers') as subscribers,
          to_regclass('public.stratops_newsletter_budget') as budget,
          to_regclass('public.stratops_audience_administrators') as administrators,
          to_regclass('public.stratops_audience_campaigns') as campaigns,
          to_regclass('public.stratops_audience_deliveries') as deliveries,
          to_regclass('public.stratops_audience_audit') as audit,
          to_regprocedure('public.stratops_audience_admin(text,text,jsonb)') as admin_rpc;
   ```

2. **Routing gate.** Confirm that the existing protected API origin serves both the dashboard URL and its assets. Use read-only checks from the authenticated AWS workstation. A 403 generated by S3 means the request missed the API and needs separately approved routing correction. A JSON or Express response alone does not establish the private origin header or cache policy. Verify the behavior is uncached and forwards the existing account header and member cookie, using the routing and logging checks in the Phase 2 runbook. Preserve all gateway protections.

   ```powershell
   curl.exe -sS -D - -o NUL 'https://app.stratops.space/api/stratops/audience-admin/'
   curl.exe -sS -D - -o NUL 'https://app.stratops.space/api/stratops/audience-admin/admin.js'
   aws --profile stratops-deploy cloudfront get-distribution-config --id E2EFV9935XX3MV --query 'DistributionConfig.CacheBehaviors.Items[].{Path:PathPattern,Origin:TargetOriginId,Cache:CachePolicyId,OriginRequest:OriginRequestPolicyId,Function:FunctionAssociations.Items[].FunctionARN}' --output json
   ```

3. **Backend.** On the workstation, commit only the reviewed dashboard change, test and runbook:

   ```powershell
   Set-Location 'C:\DX\warzone-recovery'
   if (git diff --cached --name-only) { throw 'Review existing staged changes before continuing.' }
   git add -- apps/api/src/routes.audience-admin.js apps/api/src/audience-admin/admin.js apps/api/test/audience-admin.test.js docs/04-development/stratops-audience-phase3.md
   if ($LASTEXITCODE -ne 0) { throw 'Could not stage the reviewed files.' }
   git diff --cached --stat
   git commit -m 'Prepare StratOps audience dashboard activation'
   if ($LASTEXITCODE -ne 0) { throw 'Commit failed.' }
   git push origin HEAD:main
   if ($LASTEXITCODE -ne 0) { throw 'Push failed.' }
   git rev-parse HEAD
   ```

   On EC2, under the existing PM2 identity, run:

   ```powershell
   Set-Location 'C:\websites\warzone-worker\warzone'
   git pull --ff-only origin main
   if ($LASTEXITCODE -ne 0) { throw 'Backend pull failed.' }
   git rev-parse HEAD
   # Check the SHA before continuing. In the private API configuration set:
   # STRATOPS_ACCOUNTS_ENABLED=true
   # STRATOPS_AUDIENCE_ADMIN_ENABLED=true
   # STRATOPS_AUDIENCE_CAMPAIGNS_ENABLED=false
   # STRATOPS_AUDIENCE_COMPLIANCE_VERIFIED=false
   # STRATOPS_AUDIENCE_TEST_RECIPIENT=
   pm2 restart warzone-api --update-env
   curl.exe -fsS 'https://api.battlespacex.com/health'
   ```

4. **Dashboard acceptance.** Enter StratOps and sign in with the approved account. Open `https://app.stratops.space/api/stratops/audience-admin/` with its trailing slash. After activation, expect HTTP 401 for an anonymous request through the protected origin, HTTP 403 for an ordinary member, and HTTP 200 for the administrator on the dashboard and both assets. Check `Cache-Control: private, no-store` and that an ordinary member also receives 403 from the action endpoint. Verify Members, Subscribers and Audit. Use only a separately approved test member or subscriber for production changes.
5. Keep the campaign flags off and the test recipient empty. Preview and export remain available. Approval, delivery reservations and test sends are disabled. Existing account verification, password recovery and newsletter confirmation use their separate settings.

## Member and subscriber operations

Members can be filtered by verification and account status. Suspending a member revokes the current session and outstanding verification or recovery challenges. Reactivation restores eligibility to sign in once verified and requires a new session. Revoke session signs the member out while retaining the account status. Administrator accounts are protected from these dashboard actions and managed by the database owner.

Subscriber management shows consent and confirmation status. Suppression stops future signups and delivery for the address while preserving the consent record. Account status changes leave newsletter consent independent.

## Source diagnostics

The Sources tab is served by the existing no-store administrator action. It combines the worker's general, conflict and status registry definitions with its process-local cycle diagnostics. If the loopback worker is unavailable, the existing database registry supplies an inventory of the persisted general definitions. Health evidence and per-source failure history are process-local and may be unavailable after a restart. Freshness shows whether the latest confirmed collection is within 24 hours. A successful empty collection can be healthy.

Report windows show distinct retained Intel Wire rows by original publication time, not lifetime ingestion attempts. The indexed lookup reads at most 1,000 rows over 72 hours and leaves truncated windows unavailable. Sources sharing a stored publisher ID do not each receive the publisher total. Regional coverage groups by the configured source scope and measures collection coverage, not event geography. Rejection counters are operation-level where available. Deduplication totals apply to the latest conflict cycle. Quota consumption currently uses the existing UTC-day Copernicus usage row and does not query external providers.

The API coalesces requests and caches the result for five minutes. This requires the normal API and worker rollout for live diagnostics. The dashboard ships with the API and requires no frontend publication or database migration.

## Subscription integration boundary

Use `public.stratops_members.id` as the membership identity for later Stripe work. Add a server-owned mapping from that immutable UUID to a Stripe customer ID when billing is approved. Resolve paid entitlements from verified billing events and keep them separate from account verification, suspension, newsletter consent and the administrator allowlist. The existing Stripe support flows and `stratops_subscriptions` remain separate from Phase 3. Activation adds no billing schema or payment paths.

## Delivery, retention and costs

Campaign and test delivery reserve at most 50 attempts per UTC day and 1,000 per UTC month, in addition to the existing 10 daily and 100 monthly reservations for each of membership and newsletter confirmation. Same-content campaign approval is deduplicated within the retained campaign history. Same-content tests deduplicate by UTC day. A suppression is permanent in the dashboard, and ordinary unsubscribe requires a fresh opt-in and confirmation before the subscriber is eligible again. Membership and newsletter consent remain separate. Email records show SES acceptance, skipped or unconfirmed rather than inbox delivery. An interrupted send is surfaced as unconfirmed after five minutes and is never automatically resent. Reconcile against existing SES information before considering any new delivery. Approved queue claims close after 30 days. History is visible for 90 days, with bounded old-row deletion on subsequent audience writes. If the feature is paused indefinitely, an authorized DBA can remove expired audience campaign and audit rows after the approved retention interval. Keep membership and newsletter consent records intact.

There is no additional fixed hosting charge. At the published à la carte SES rate, 1,000 additional attempts cost up to **US$0.10/month** in base sending. At the published Essentials rate, that estimate is **US$0.16/month**, before small data charges. The corresponding estimates including the two existing transactional maxima are US$0.12 and about US$0.19. The messages have no attachments. Confirm the existing pricing plan, metered features, release storage/invalidation usage and account-wide charges separately. The application limit applies only to these StratOps send paths and no plan upgrade is required. [Amazon SES pricing](https://aws.amazon.com/ses/pricing/)

## Rollback

- Set `STRATOPS_AUDIENCE_CAMPAIGNS_ENABLED=false` and `STRATOPS_AUDIENCE_COMPLIANCE_VERIFIED=false`, clear the test mailbox, and set `STRATOPS_AUDIENCE_ADMIN_ENABLED=false` if the dashboard must close. Restart only `warzone-api`. Keep campaigns, receipts, administrator decisions and counters for reconciliation. A Phase 3 rollback does not require removing additive SQL.
- If an API code rollback is needed, revert the reviewed audience administration commit through Git, pull the approved revert on EC2, and restart only warzone-api. The existing frontend and S3-backed entry workflow do not need a rollback for this API-only release.
