# Audience Administration directory release

The private dashboard and API continue to use the account-origin header, current member session, administrator allowlist and same-origin JSON POST checks. The directory migration adds a primary administrator setting, per-administrator read receipts and a result field to the existing audit table. New signups are unread from the migration's activation time. The Overview also shows recent registrations and subscriptions from the preceding seven days. Marking visible registrations as read leaves the other pages and other administrators' receipts untouched.

Newsletter actions use the existing normalized subscriber record. An administrator can resend confirmation for a pending subscriber request with current consent, subject to the existing 24-hour wait and daily and monthly send limits. A fresh or renewed opt-in goes through the existing public signup form. Administrators cannot use these controls to create consent, confirm on behalf of a subscriber or remove a suppression. Unsubscribe cancels pending confirmation and preserves the existing consent fields. [CRTC consent and unsubscribe guidance](https://crtc.gc.ca/eng/com500/faq500.htm)

## Deployment

Apply after the existing newsletter, accounts and Audience Administration Phase 3 migrations. From the approved database connection, run:

```powershell
psql -v ON_ERROR_STOP=1 -f .\docs\04-development\stratops-audience-directory.sql
```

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
