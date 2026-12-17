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

Use the existing recovery journals and clear outstanding release integrity checks. Carry out the following only after the change, source revision and each production operation are approved. The backend Git lane requires an approved committed and published revision that includes both existing template sources under `dev/marketing/email-tools/templates` and the private dashboard files under `apps/api/src/audience-admin`. Use a clean release source and pin the same revision for both sites.

```powershell
.\scripts\release-stratops.ps1 -Status
.\scripts\release-stratops.ps1 -Backend -DryRun
.\scripts\release-stratops.ps1 -Backend -Execute
.\scripts\release-stratops.ps1 -App -DryRun
.\scripts\release-stratops.ps1 -Marketing -DryRun
```

1. Before publishing frontend controls, verify the exact marketing/application origin, the two host-only secure membership cookies, CloudFront origin headers, IIS proxy rewrite and uncached forwarding per the [Phase 2 runbook](stratops-accounts-phase2.md). Keep request body, cookie and private origin header logging off. Verify other APIs, BattlespaceX login and newsletter confirmation/unsubscribe. On the portal use an approved test account, replace its session and verify that the old session is rejected. Keep public registration or newsletter sending closed until its existing relay, sender, exact-origin and quota gates pass.
2. From the reviewed release source set `$env:STRATOPS_ACCOUNTS_PUBLIC='true'` for publishing account controls, and retain the approved newsletter and Cloudflare Analytics values. Run `npm run build` once to produce `production/` and `public-site/`. Confirm the only email tools in the public output are the logo and three header images under `assets/images/email/` on marketing. Preview the six email variants from the dashboard after backend activation.
3. **Use the coordinated [Entry Gateway activation runbook](stratops-entry-gateway.md) for the application and marketing publish.** Its `Sync-StratOpsEntryRelease -DryRun` and `Sync-StratOpsEntryRelease -MarketingHtml -DryRun` produce the two publication plans. Execute `Sync-StratOpsEntryRelease` to upload reviewed assets and public pages. Then install the exact matching private application document on EC2, verify the existing IIS and origin-header configuration, and activate the API gate with the existing uncached CloudFront API behavior. Follow the runbook's exact Default-function, S3 deny, alias and alternate-origin order. Once gateway probes pass, execute `Sync-StratOpsEntryRelease -MarketingHtml` and finish the runbook's invalidations and smoke checks. Verify the new-tab entry, desktop restriction, acknowledgment, guest path, region selection, Poster Generator and report routes under the same runbook. Do not run standalone `-App -Execute` or `-Marketing -Execute` for this coordinated cutover. The public marketing launch is available to anyone. Single-use exchange and expiry constrain replay.
4. After upstream and origin tests pass, provision one verified administrator, enable `STRATOPS_AUDIENCE_ADMIN_ENABLED` and run `pm2 restart warzone-api --update-env` under the existing API service identity. Verify direct API origin denial, anonymous and ordinary-member denial on both route prefixes, authenticated navigation and private no-store responses. Check the desktop and mobile email previews, HTML export and only the approved test mailbox if SES testing is separately authorized. Otherwise keep SMTP mocked. Inspect the HTML in Outlook, Gmail and a mobile client before authorizing campaigns.
5. Only after separate approval and verification of consent scope, sender and AWS account/region pricing, enable `STRATOPS_AUDIENCE_COMPLIANCE_VERIFIED` and `STRATOPS_AUDIENCE_CAMPAIGNS_ENABLED` and restart only the API. Campaign approval stores a snapshot of current confirmed v1 consent. Reserving a send and retrieving the recipient immediately before SMTP both recheck eligibility. SMTP already handed off cannot be recalled. An approval does not send: an administrator must start and confirm a bounded batch in Campaigns. One request claims one send. Each dashboard batch is limited to ten. The operator returns for additional batches.

## Delivery, retention and costs

Campaign and test delivery reserve at most 50 attempts per UTC day and 1,000 per UTC month, in addition to the existing 10 daily and 100 monthly reservations for each of membership and newsletter confirmation. Same-content campaign approval is deduplicated within the retained campaign history. Same-content tests deduplicate by UTC day. A suppression is permanent in the dashboard, and ordinary unsubscribe requires a fresh opt-in and confirmation before the subscriber is eligible again. Membership and newsletter consent remain separate. Email records show SES acceptance, skipped or unconfirmed rather than inbox delivery. An interrupted send is surfaced as unconfirmed after five minutes and is never automatically resent. Reconcile against existing SES information before considering any new delivery. Approved queue claims close after 30 days. History is visible for 90 days, with bounded old-row deletion on subsequent audience writes. If the feature is paused indefinitely, an authorized DBA can remove expired audience campaign and audit rows after the approved retention interval. Keep membership and newsletter consent records intact.

There is no additional fixed hosting charge. At the published à la carte SES rate, 1,000 additional attempts cost up to **US$0.10/month** in base sending. At the published Essentials rate, that estimate is **US$0.16/month**, before small data charges. The corresponding estimates including the two existing transactional maxima are US$0.12 and about US$0.19. The messages have no attachments. Confirm the existing pricing plan, metered features, release storage/invalidation usage and account-wide charges separately. The application limit applies only to these StratOps send paths and no plan upgrade is required. [Amazon SES pricing](https://aws.amazon.com/ses/pricing/)

## Rollback

- Set `STRATOPS_AUDIENCE_CAMPAIGNS_ENABLED=false` and `STRATOPS_AUDIENCE_COMPLIANCE_VERIFIED=false`, clear the test mailbox, and set `STRATOPS_AUDIENCE_ADMIN_ENABLED=false` if the dashboard must close. Restart only `warzone-api`. Keep campaigns, receipts, administrator decisions and counters for reconciliation. A Phase 3 rollback does not require removing additive SQL.
- For the latest journaled backend release, preview `.\scripts\release-stratops.ps1 -Rollback -ReleaseId $releaseId -DryRun`, then use `-Execute` instead of `-DryRun` after approval. Verify the restored revision and API health.
- For gateway or website rollback, follow the restore order in the [gateway runbook](stratops-entry-gateway.md). Use its fail-closed emergency pause if a full rollback is pending. Restore matching website HTML, assets, private EC2 document, distribution function, bucket policy and caches together. Preserve the entry nonce table, the newsletter confirmation/unsubscribe signer and all existing deployment journals.
