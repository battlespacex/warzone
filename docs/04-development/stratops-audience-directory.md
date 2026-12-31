# Audience Administration directory release

The private dashboard and API continue to use the account-origin header, current member session, administrator allowlist and same-origin JSON POST checks. The directory migration adds a primary administrator setting, per-administrator read receipts and a result field to the existing audit table. New signups are unread from the migration's activation time. The Overview also shows recent registrations and subscriptions from the preceding seven days. Marking visible registrations as read leaves the other pages and other administrators' receipts untouched.

Newsletter actions use the existing normalized subscriber record. After the confirmation and audit upgrade, an administrator can resend a confirmation for a pending subscriber request with current consent 15 minutes after the latest signup or confirmation reservation. The public signup wait stays at 24 hours, and confirmation deliveries share the existing limits of 10 per UTC day and 100 per UTC month. A fresh or renewed opt-in goes through the existing public signup form. Administrators cannot use these controls to create consent, confirm on behalf of a subscriber or remove a suppression. Unsubscribe cancels pending confirmation and preserves the existing consent fields. [CRTC consent and unsubscribe guidance](https://crtc.gc.ca/eng/com500/faq500.htm)

## Deployment

Apply after the existing newsletter, accounts and Audience Administration Phase 3 migrations. From the approved database connection, run:

```powershell
psql -v ON_ERROR_STOP=1 -f .\docs\04-development\stratops-audience-directory.sql
```

The current full install already includes the 15-minute administrator cooldown and audit fields. For an existing installation, use the [incremental upgrade](#confirmation-cooldown-and-audit-upgrade) before publishing the backend.

If one administrator exists at migration time, the migration designates that account as primary. If there are multiple administrators, verify the intended primary identity and set it explicitly as the database owner. Dashboard administrator management stays closed until a primary is configured.

```sql
select a.member_id, m.email, m.verified_at, m.suspended_at
from public.stratops_audience_administrators a
join public.stratops_members m on m.id = a.member_id;

update public.stratops_audience_directory_settings s
set primary_admin_id = a.member_id
from public.stratops_audience_administrators a
join public.stratops_members m on m.id = a.member_id
where s.singleton and s.primary_admin_id is null
    and a.member_id = '<approved-primary-member-id>'::uuid
    and m.verified_at is not null and m.suspended_at is null
returning s.primary_admin_id;
```

Release the approved clean backend commit. The API serves the dashboard HTML, CSS and JavaScript. The existing app routing and email settings apply.

```powershell
$releaseCommit = (git rev-parse HEAD).Trim()
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -DryRun
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -Execute
```

Run the SQL fixture only on a disposable database after the migration. After an approved release, use approved test accounts to verify that a standard member receives 403, the primary account is protected, the old session fails after revocation or demotion, and notification counts stay read after signing in again. Leave the old Phase 3 procedure installed so the preceding backend release can still serve its dashboard during a rollback.

## Confirmation cooldown and audit upgrade

1. On an existing installation, apply the migration below through the approved database connection. It replaces the directory function and adds one nullable audit column in a single transaction. Existing records retain their values and IDs.

   ```powershell
   psql -v ON_ERROR_STOP=1 -f .\docs\04-development\stratops-audience-directory-confirmation-audit.sql
   ```

2. Publish the reviewed backend commit using the backend-only commands above. The release restarts `warzone-api`, which loads the shared HTML templates at startup and serves the dashboard script. For eligible address-free confirmations, verify that `STRATOPS_AUDIENCE_ADDRESS_FREE_CONFIRMATION_RESENDS=true` is already configured or has been approved for the applicable recipients and jurisdictions. Use **Send Subscription Confirmation** for the resend.

3. In the deployed dashboard, check a controlled pending signup less than 15 minutes old in Members and Subscribers. Both confirmation actions should be disabled and show the remaining wait and local availability time. Confirm the actions become available at expiry, then test one resend to the controlled mailbox. Confirm the dashboard reports SMTP acceptance and verify receipt separately. Compare the resend, a website confirmation, and the dashboard preview. Where test mailboxes are available, open the messages in both themes in Zoho Mail, Gmail, Outlook, and the mobile apps. Check logo and CTA contrast, text selection, links, and narrow-width layout. Check the Audit tab and verify a standard member still receives 403. Run `stratops-audience-directory-test.sql` only on a disposable database.

Audit identities come from current directory records. A newsletter-only subscriber displays their email, with a name when an associated member record exists. Missing or ambiguous historical identities display as unavailable, with any retained UUIDs in the details.

To roll back, restore the prior approved backend release. For a database rollback, restore the directory function definition from the prior approved release. The nullable `target_kind` column and audit records can stay in place.
