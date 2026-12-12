# StratOps audience Phase 1

Phase 1 adds optional web analytics and double-opt-in newsletters. Both websites use the same private StratOps newsletter API and subscriber list. The existing billing table and account flows are outside this release.

## Cloudflare Web Analytics

1. In a free Cloudflare account, open **Web Analytics**, choose **Add a site**, and create one site for `stratops.space` and another for `app.stratops.space`. Use manual beacon installation. Keep the existing DNS, hosting, and CloudFront distributions.
2. Set `STRATOPS_MARKETING_ANALYTICS_TOKEN` and `STRATOPS_APP_ANALYTICS_TOKEN` in the build shell to the public Web Analytics token for each site. Leave either variable unset to disable its beacon. No dashboard API key is used.
3. The free product supports up to ten sites that are not proxied through Cloudflare. It reports visits, page views, referrers, country, device, browser, operating system, and performance where available. Cloudflare defines visits using page-view referral behaviour. These measures cannot provide exact unique people, dependable returning-user cohorts, account totals, guest-session counts, or in-app conversion. Use the Cloudflare dashboard for its aggregate figures. [Free limits](https://developers.cloudflare.com/web-analytics/limits/) · [Metric definitions](https://developers.cloudflare.com/web-analytics/data-metrics/high-level-metrics/) · [Dimensions](https://developers.cloudflare.com/web-analytics/data-metrics/dimensions/)

Phase 1 collects page-level metrics only. A beacon is scheduled after page load on configured production origins. Page loads with query strings, fragments, or a referrer containing either are omitted. There is no product-event endpoint, identity reconciliation, storage, polling, or database usage for analytics.

## Newsletter configuration

Use only an existing SMTP relay that the owner confirms permits this traffic within its existing allowance, with a hard stop before paid usage. The existing AWS contact setup is separate from this feature. Keep signup disabled if there is any uncertainty about incremental email or infrastructure charges. The public [StratOps Intelligence page](https://stratops.space/intelligence/) is available without email delivery.

Set these variables privately on the existing API service before enabling newsletter signup.

| Variable | Required value |
| --- | --- |
| `STRATOPS_NEWSLETTER_ENABLED` | `true` after the migration and SMTP checks |
| `STRATOPS_NEWSLETTER_SMTP_NO_OVERAGE` | `true` only after verifying the existing relay prevents paid overages |
| `STRATOPS_NEWSLETTER_SMTP_URL` | Existing relay URL, using TLS on port 465 or mandatory STARTTLS on port 587 |
| `STRATOPS_NEWSLETTER_SMTP_USER` and `STRATOPS_NEWSLETTER_SMTP_PASSWORD` | Existing SMTP credentials |
| `STRATOPS_NEWSLETTER_FROM` | Verified sender and monitored reply address for StratOps |
| `STRATOPS_NEWSLETTER_SENDER_IDENTITY` | Confirmed legal sender identification |
| `STRATOPS_NEWSLETTER_MAILING_ADDRESS` | Confirmed valid mailing address |
| `STRATOPS_NEWSLETTER_TOKEN_KEY` | Private, stable 32-byte random key encoded as 64 hexadecimal characters |
| `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` | Existing API-only database configuration |

Check the EC2 service account can run `curl.exe --version` with SMTP/SMTPS support and curl 8.3 or later. Verify it can use the already-approved relay with the existing sender identity and TLS configuration. Phase 1 adds no npm or worker dependencies. Sender identification, express consent, and functional unsubscribe are needed for Canadian commercial email. [curl variable support](https://curl.se/docs/manpage.html#Variables) · [CRTC anti-spam guidance](https://crtc.gc.ca/eng/internet/anti/reg.htm)

Set `STRATOPS_NEWSLETTER_PUBLIC=true` in the webpack build shell for both sites only after verifying the API and relay. With the flag unset, both forms show the unavailable state and make zero newsletter availability or signup requests. The confirmation and unsubscribe screens stay accessible for existing links when the API signer remains configured.

The database reserves at most **10 confirmation attempts per UTC day**, **100 per UTC month**, and **5,000 subscriber rows**. Signup also uses per-peer and process request limits, two in-flight signup or SMTP operations, a 24-hour retry interval for pending addresses, and separate per-action daily database-call limits per API process. No email campaigns, recurring tasks, or automatic plan changes are included. These application limits still use some existing EC2, CloudFront, and Supabase capacity when enabled. Confirm capacity before activation and keep the existing Supabase spend cap enabled.

## Manual release

1. Review and apply [the additive migration](stratops-newsletter-phase1.sql) once in Supabase SQL Editor. Confirm table RLS and privileges with the read-only check below. Subscriber records remain service-role-only.
2. Build with `npm run build` after setting the desired public flags. Commit and publish only reviewed source through the existing workflow. Pull the reviewed API code and restart the existing **API** service with the intended environment. The worker needs no restart.
3. Upload `public-site/` to the existing marketing bucket and `production/` to the existing operational app bucket. Upload new hashed assets before their HTML and invalidate the two affected CloudFront distributions.
4. Before making signup public, verify `GET /stratops/newsletter/availability` accepts only the two StratOps origins and reports the expected configuration. Test with a controlled mailbox and verify the sender details and the confirmation and unsubscribe links. Use the checklist below for both sites.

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
- With settings disabled, confirm there are no newsletter requests or analytics beacons. With analytics configured, confirm one deferred Cloudflare beacon per eligible page and the expected token for each hostname. Exercise the app’s normal guest entry and globe interaction.
- With existing SMTP confirmed and configured, submit a controlled address on one site and the same address on the other. Check for a single confirmation email, pending status before explicit confirmation, and working unsubscribe. Opening a link alone should leave the subscription unchanged. Repeat with an invalid address or missing consent.

## Rollback

Set `STRATOPS_NEWSLETTER_ENABLED=false` and restart the API to close signup. Keep the newsletter routes, database records and the same signer available so issued unsubscribe links continue to work. Unset the public build flag and analytics tokens, rebuild, and manually upload the two frontend outputs. Keep the marketing confirmation and unsubscribe page available for issued links. Preserve the consent and suppression records when rolling back UI or analytics.
