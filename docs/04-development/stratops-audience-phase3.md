# StratOps membership, Entry Gateway and audience administration release

The private dashboard is at `https://app.stratops.space/api/stratops/audience-admin/`. Sign in through the existing operational entry flow with an approved StratOps member account. Each dashboard asset and action checks the existing account-origin header and the database allowlist against the current, verified, unsuspended member session. Actions also require the exact application Origin and a JSON POST. Guests, ordinary members and BattlespaceX accounts have no administrative access. The dashboard uses the existing app distribution's uncached API behavior. Cloudflare Analytics continues to provide public traffic analytics.

## SQL and administrator provisioning

1. Check the [Phase 1 newsletter migration](stratops-newsletter-phase1.sql), [Phase 2 membership migration](stratops-accounts-phase2.sql) and [Entry Gateway nonce migration](stratops-entry-gateway.sql). Confirm existing objects through catalog metadata. Apply only a missing prerequisite after review. The Phase 1 and 2 scripts are initial migrations.
2. On disposable PostgreSQL with the `anon`, `authenticated` and `service_role` roles, apply Phase 1, Phase 2 and [Phase 3](stratops-audience-phase3.sql) in order, with each command stopping on SQL errors. Apply Phase 3 a second time to check idempotency. Run [the rollback-only SQL fixture](stratops-audience-phase3-test.sql). In two independent connections with the fixture data committed to a disposable database, race two final-quota reservations and two claims for the same campaign. Verify exactly one accepted reservation per remaining budget slot, at most one in-flight claim for that campaign, and unchanged transactional counters.
3. After SQL acceptance and separate production release approval, run the audited Phase 3 migration as the database owner in the existing Supabase project. Confirm RLS on the four private tables, denied direct access for anonymous, authenticated and service roles, and execution restricted to service role and function owner. Recheck the existing newsletter and membership RPC grants. The migration adds four private tables and four campaign counter columns to the existing budget row.
4. With an independently verified account owner and approved immutable member UUID, an authorized DBA may provision access with the following SQL. Substitute both approved values inside the private SQL editor and require one returned ID on the first grant. A repeated grant returns zero rows. For offboarding, remove the exact UUID from `public.stratops_audience_administrators` and revoke its existing member session if required. Only the database owner manages administrator roles.

```sql
insert into public.stratops_audience_administrators(member_id)
select id from public.stratops_members
where id = '<approved-member-uuid>'::uuid
  and email = '<approved-verified-stratops-email>'
  and verified_at is not null
  and suspended_at is null
on conflict do nothing
returning member_id;
```

## Configuration

| Name | Purpose |
| --- | --- |
| `STRATOPS_AUDIENCE_ADMIN_ENABLED` | API dashboard switch. Defaults off and requires `STRATOPS_ACCOUNTS_ENABLED=true`. |
| `STRATOPS_AUDIENCE_TEST_RECIPIENT` | Optional, single approved operator-controlled test mailbox. Omitting it prevents test delivery. |
| `STRATOPS_AUDIENCE_CAMPAIGNS_ENABLED` | Separately authorizes campaign approval and sending. Defaults off. |
| `STRATOPS_AUDIENCE_COMPLIANCE_VERIFIED` | Set to `true` only after the sender, valid public mailing address, working contact and unsubscribe process have been verified for the applicable recipients and jurisdictions. |

Reuse `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, `STRATOPS_ACCOUNTS_ORIGIN_KEY`, the existing `STRATOPS_NEWSLETTER_SES_ENABLED`, `STRATOPS_NEWSLETTER_SENDER_VERIFIED`, `STRATOPS_NEWSLETTER_FROM`, `STRATOPS_NEWSLETTER_SMTP_URL`, `STRATOPS_NEWSLETTER_SMTP_USER`, `STRATOPS_NEWSLETTER_SMTP_PASSWORD`, `STRATOPS_NEWSLETTER_SENDER_IDENTITY`, `STRATOPS_NEWSLETTER_MAILING_ADDRESS` and `STRATOPS_NEWSLETTER_TOKEN_KEY`. See the [account settings](stratops-accounts-phase2.md), [newsletter and analytics settings](stratops-audience-phase1.md) and [gateway settings](stratops-entry-gateway.md). Use a valid business mailing address authorized for public disclosure. Keep production values in the existing private API environment and existing CloudFront origin configuration. Keep admin flags off through the backend install. Manage the API environment separately through the approved PM2 service identity. The existing release script disables automated environment patches. [CRTC commercial email requirements](https://crtc.gc.ca/eng/com500/faq500.htm) · [FTC CAN-SPAM compliance guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)

## Release sequence

The dashboard is served by the API, including its private JavaScript and CSS. Phase 3 does not require a frontend build or upload. Keep the existing S3-backed entry workflow and public assets. The dashboard email renderer uses the reviewed template sources in `dev/marketing/email-tools/templates` and the existing public marketing email images.

1. Verify the named production Supabase project is the one configured for the running API. In its SQL editor, run the following read-only query. If the Phase 1 and 2 objects exist, do not replay those initial migrations. Apply only the existing [Phase 3 migration](stratops-audience-phase3.sql) as database owner, after approval and disposable database verification. Run the query again and check the Phase 3 grants and RLS described above. Use the provisioning SQL in this document for one verified administrator.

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
   git add -- apps/api/src/audience-admin/admin.js apps/api/test/audience-admin.test.js docs/04-development/stratops-audience-phase3.md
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
   pm2 restart warzone-api --update-env
   curl.exe -fsS 'https://api.battlespacex.com/health'
   ```

4. **Dashboard acceptance.** Enter StratOps and sign in with the verified StratOps member account. Use the account dialog, which is separate from BattlespaceX sign-in. Open `https://app.stratops.space/api/stratops/audience-admin/` with its trailing slash. Confirm private no-store responses, anonymous denial, ordinary-member denial and approved administrator access. Check Overview, Members, Subscribers, Composer, Campaigns and Audit. Preview and export the existing email variants. Confirm existing newsletter confirmation and unsubscribe still work with a controlled mailbox if approved. If the account dialog is absent from the published frontend, that is a separate Phase 2 publication with `STRATOPS_ACCOUNTS_PUBLIC=true` via the normal [build and desktop S3 upload workflow](stratops-s3-entry-publication.md).
5. Keep campaigns disabled until a separately authorized controlled-mailbox test passes and the existing sender, consent, unsubscribe and delivery gates have been reviewed. Then enable both campaign flags only if approved. Restart only the API for an environment change. An approval records the eligible audience and does not send. An administrator starts bounded delivery batches from Campaigns.

## Subscription integration boundary

Audience membership sessions are separate from Supabase Auth and billing. Existing Stripe support flows and `stratops_subscriptions` do not prove a subscription belongs to a StratOps member. A future paid membership integration needs an explicit immutable member-to-Stripe identity mapping and a server-verified entitlement lifecycle. Audience administrator permissions come from the database allowlist and never from a subscription.

## Delivery, retention and costs

Campaign and test delivery reserve at most 50 attempts per UTC day and 1,000 per UTC month, in addition to the existing 10 daily and 100 monthly reservations for each of membership and newsletter confirmation. Same-content campaign approval is deduplicated within the retained campaign history. Same-content tests deduplicate by UTC day. A suppression is permanent in the dashboard, and ordinary unsubscribe requires a fresh opt-in and confirmation before the subscriber is eligible again. Membership and newsletter consent remain separate. Email records show SES acceptance, skipped or unconfirmed rather than inbox delivery. An interrupted send is surfaced as unconfirmed after five minutes and is never automatically resent. Reconcile against existing SES information before considering any new delivery. Approved queue claims close after 30 days. History is visible for 90 days, with bounded old-row deletion on subsequent audience writes. If the feature is paused indefinitely, an authorized DBA can remove expired audience campaign and audit rows after the approved retention interval. Keep membership and newsletter consent records intact.

There is no additional fixed hosting charge. At the published à la carte SES rate, 1,000 additional attempts cost up to **US$0.10/month** in base sending. At the published Essentials rate, that estimate is **US$0.16/month**, before small data charges. The corresponding estimates including the two existing transactional maxima are US$0.12 and about US$0.19. The messages have no attachments. Confirm the existing pricing plan, metered features, release storage/invalidation usage and account-wide charges separately. The application limit applies only to these StratOps send paths and no plan upgrade is required. [Amazon SES pricing](https://aws.amazon.com/ses/pricing/)

## Rollback

- Set `STRATOPS_AUDIENCE_CAMPAIGNS_ENABLED=false` and `STRATOPS_AUDIENCE_COMPLIANCE_VERIFIED=false`, clear the test mailbox, and set `STRATOPS_AUDIENCE_ADMIN_ENABLED=false` if the dashboard must close. Restart only `warzone-api`. Keep campaigns, receipts, administrator decisions and counters for reconciliation. A Phase 3 rollback does not require removing additive SQL.
- If an API code rollback is needed, revert the reviewed audience administration commit through Git, pull the approved revert on EC2, and restart only warzone-api. The existing frontend and S3-backed entry workflow do not need a rollback for this API-only release.
