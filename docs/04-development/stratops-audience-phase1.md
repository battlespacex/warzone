# StratOps audience Phase 1

Phase 1 adds optional web analytics and double-opt-in newsletters. Both websites use the same private StratOps newsletter API and subscriber list. The existing billing table and account flows are outside this release.

## Cloudflare Web Analytics

1. In a free Cloudflare account, open **Web Analytics**, choose **Add a site**, and create one site for `stratops.space` and another for `app.stratops.space`. Use manual beacon installation. Keep the existing DNS, hosting, and CloudFront distributions.
2. Set `STRATOPS_MARKETING_ANALYTICS_TOKEN` and `STRATOPS_APP_ANALYTICS_TOKEN` in the build shell to the public Web Analytics token for each site. Leave either variable unset to disable its beacon. No dashboard API key is used.
3. The free product supports up to ten sites that are not proxied through Cloudflare. It reports visits, page views, referrers, country, device, browser, operating system, and performance where available. Cloudflare defines visits using page-view referral behaviour. These measures cannot provide exact unique people, dependable returning-user cohorts, account totals, guest-session counts, or in-app conversion. Use the Cloudflare dashboard for its aggregate figures. [Free limits](https://developers.cloudflare.com/web-analytics/limits/) · [Metric definitions](https://developers.cloudflare.com/web-analytics/data-metrics/high-level-metrics/) · [Dimensions](https://developers.cloudflare.com/web-analytics/data-metrics/dimensions/)

Phase 1 collects page-level metrics only. A beacon is scheduled after page load on configured production origins. Page loads with query strings, fragments, or a referrer containing either are omitted. There is no product-event endpoint, identity reconciliation, storage, polling, or database usage for analytics.

## Newsletter configuration

Use the existing regional Amazon SES SMTP endpoint and dedicated StratOps credentials. The authorized newsletter email budget is **USD $5 per month**. At 100 accepted sends, published base send charges are USD $0.01 on à la carte pricing or USD $0.016 on Essentials. The application limits its own single-recipient, plain-text messages. Check the actual SES plan and existing charges before activation, since AWS can bill separately for data transfer, account and regional features, and usage outside this route. [Amazon SES pricing](https://aws.amazon.com/ses/pricing/)

Set these variables privately on the existing API service before enabling newsletter signup.

| Variable | Required value |
| --- | --- |
| `STRATOPS_NEWSLETTER_ENABLED` | `true` when ready to accept signups at the API |
| `STRATOPS_NEWSLETTER_SES_ENABLED` | `true` to explicitly activate usage-based SES sending |
| `STRATOPS_NEWSLETTER_SMTP_URL` | `smtp://email-smtp.<verified-aws-region>.amazonaws.com:587`. The client requires STARTTLS, certificate verification and TLS 1.2 or newer |
| `STRATOPS_NEWSLETTER_SMTP_USER` and `STRATOPS_NEWSLETTER_SMTP_PASSWORD` | Existing dedicated SES SMTP credentials for the same region |
| `STRATOPS_NEWSLETTER_FROM` | `noreply@stratops.space` |
| `STRATOPS_NEWSLETTER_SENDER_IDENTITY` | Confirmed legal sender identification as one line of public text |
| `STRATOPS_NEWSLETTER_MAILING_ADDRESS` | Confirmed valid mailing address as one line of public text |
| `STRATOPS_NEWSLETTER_SENDER_VERIFIED` | `true` after confirming the legal identity, mailing address, and public contact form |
| `STRATOPS_NEWSLETTER_TOKEN_KEY` | Private, stable 32-byte random key encoded as 64 hexadecimal characters |
| `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` | Existing API-only database configuration |

Remove the obsolete `STRATOPS_NEWSLETTER_SMTP_NO_OVERAGE` setting when convenient. Check that the EC2 API account can run `curl.exe --version` with SMTP support and curl 8.3 or later. Verify SES production access in the same region before accepting public signups. Sandbox delivery is limited to verified recipients and the SES mailbox simulator. [curl variable support](https://curl.se/docs/manpage.html#Variables) · [SES production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)

Before setting `STRATOPS_NEWSLETTER_SENDER_VERIFIED=true`, confirm the identity identifies the sender and any party on whose behalf the message is sent. Use a valid, current mailing address where the sender can be contacted. Confirm that the [public StratOps contact form](https://stratops.space/contact/) works and keep the published contact details valid for at least 60 days after sending. The message includes this contact URL and an unsubscribe link. [CRTC sender and unsubscribe requirements](https://crtc.gc.ca/eng/com500/faq500.htm)

Set `STRATOPS_NEWSLETTER_PUBLIC=true` in the webpack build shell for both sites only after verifying the API and relay. With the flag unset, both forms show the unavailable state and make zero newsletter availability or signup requests. The confirmation and unsubscribe screens stay accessible for existing links when the API signer remains configured.

The database reserves at most **10 confirmation attempts per UTC day**, **100 per UTC month**, and **5,000 subscriber rows**. Signup also uses per-peer and process request limits, two in-flight signup or SMTP operations, a 24-hour retry interval for pending addresses, and separate per-action daily database-call limits per API process. No email campaigns, recurring tasks, or automatic plan changes are included. These application limits still use some existing EC2, CloudFront, and Supabase capacity when enabled. Confirm capacity before activation and keep the existing Supabase spend cap enabled.

## Manual release

The migration and RLS checks are already complete in production. The SES update requires only an API release. After publishing the reviewed backend commit, use the existing production checkout and PM2 identity on EC2. Confirm the process name and checkout match the production service before restarting.

```powershell
Set-Location 'C:\websites\warzone-worker\warzone'
git status --short
git pull --ff-only
pm2 describe warzone-api
# Set the private API values above in apps/api/.env.production before restarting.
pm2 restart warzone-api --update-env
curl.exe -fsS 'https://api.battlespacex.com/health'
curl.exe -fsS -H 'Origin: https://stratops.space' 'https://api.battlespacex.com/stratops/newsletter/availability'
curl.exe -fsS -H 'Origin: https://app.stratops.space' 'https://api.battlespacex.com/stratops/newsletter/availability'
```

Use a controlled mailbox before publishing the signup forms. Enabling the API makes its signup route reachable even with the forms disabled. To publish previously disabled forms, retain both working public analytics tokens in the build shell. Use your existing verified bucket names, distribution IDs, and AWS CLI profile. These commands assume the build outputs are served from the existing bucket roots.

```powershell
$env:STRATOPS_NEWSLETTER_PUBLIC = 'true'
npm run build
# Set $StratOpsMarketingBucket, $StratOpsAppBucket, $StratOpsMarketingDistribution,
# and $StratOpsAppDistribution to the existing verified targets.
aws s3 sync public-site/ "s3://$StratOpsMarketingBucket/" --exclude '*.html'
aws s3 sync production/ "s3://$StratOpsAppBucket/" --exclude '*.html'
aws s3 sync public-site/ "s3://$StratOpsMarketingBucket/" --exclude '*' --include '*.html'
aws s3 sync production/ "s3://$StratOpsAppBucket/" --exclude '*' --include '*.html'
aws cloudfront create-invalidation --distribution-id $StratOpsMarketingDistribution --paths '/*'
aws cloudfront create-invalidation --distribution-id $StratOpsAppDistribution --paths '/*'
```

```sql
select
  not has_table_privilege('anon', 'public.stratops_newsletter_subscribers', 'SELECT')
    and not has_table_privilege('authenticated', 'public.stratops_newsletter_subscribers', 'SELECT')
    and not has_table_privilege('anon', 'public.stratops_newsletter_subscribers', 'UPDATE')
    as subscriber_access_blocked,
  not has_function_privilege('anon', 'public.stratops_newsletter_claim(text,text,text)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.stratops_newsletter_apply(text,text)', 'EXECUTE')
    as anonymous_and_member_rpc_blocked,
  (select relrowsecurity from pg_class where oid = 'public.stratops_newsletter_subscribers'::regclass)
    as subscriber_rls_enabled;
```

Every column should return true. In an approved test environment, exercise the migration with fixtures for duplicate signup, expired confirmation, unsubscribe and re-opt-in, suppression, and the daily and monthly caps. Do not seed real subscribers as test data.

## Browser checklist

- At desktop and mobile widths, expand the marketing footer form and the app’s **About → Governance** form. Tab through the fields and privacy link. Confirm consent starts unchecked.
- With newsletter forms disabled, confirm there are no availability or signup requests. Confirm one deferred Cloudflare beacon per eligible page and the expected token for each hostname. Exercise the app’s normal guest entry and globe interaction.
- When the API is enabled, test using the same controlled mailbox from both origins. Expect HTTP 202 from both requests and one confirmation email. HTTP 202 records request acceptance, so verify delivery in the inbox. Check From, sender identification, mailing address, and the public contact link. Confirm the private row stays pending until explicit confirmation, becomes active, then becomes unsubscribed after the unsubscribe button is pressed. Opening either link alone should leave the state unchanged. Repeat from the forms after launch.

```powershell
$newsletterTestMailbox = Read-Host 'Controlled newsletter test mailbox'
$newsletterTestBody = @{ email = $newsletterTestMailbox; consent = $true; website = '' } | ConvertTo-Json -Compress
foreach ($newsletterTestOrigin in @('https://stratops.space', 'https://app.stratops.space')) {
    $newsletterTestResponse = Invoke-WebRequest -UseBasicParsing -Method Post -Uri 'https://api.battlespacex.com/stratops/newsletter/subscribe' -Headers @{ Origin = $newsletterTestOrigin } -ContentType 'application/json' -Body $newsletterTestBody
    $newsletterTestResponse.StatusCode
}
```

## Rollback

Set `STRATOPS_NEWSLETTER_ENABLED=false` and restart the API to close signup. Keep the newsletter routes, database records and the same signer available so issued unsubscribe links continue to work. To return both forms to their static unavailable state, unset the public newsletter build flag and rebuild with the existing analytics tokens. Keep the marketing confirmation and unsubscribe page available for issued links.
