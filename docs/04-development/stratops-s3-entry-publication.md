# StratOps production uploads with S3-backed protected entry

## One-time migration

1. Keep the working EC2 private HTML and its matching hashed assets as the rollback baseline. Confirm the existing protected gateway works before changing the document source. Keep the exact app-root behavior, viewer functions, API/IIS redirect handling, nonce store, and signing keys. Verify the EC2 API service can run AWS CLI v2 via PATH with the existing instance profile and IMDSv2. No npm package or workstation SSO credential is needed on EC2.
2. On the **existing app bucket** `warzone.battlespacex.com`, grant the API instance role `s3:GetObject` on only `arn:aws:s3:::warzone.battlespacex.com/pages/index.html` in its IAM policy. The reader does not need list, write, delete, or version permissions. Keep S3 Block Public Access and bucket-owner-enforced ownership. Update the existing explicit denial atomically. Split the exact key out of any overlapping deny for current reads and replace its current-read protection with this statement, substituting the existing EC2 role ARN. Keep the original deny for every other alias and for all version reads, including this key. Any broader existing explicit deny that still covers this key must be reconciled with the exact role exception before cutover. Do not grant this read to CloudFront, the desktop uploader, or a public principal.

   ```json
   {
     "Sid": "DenyStratOpsEntryReadExceptApiRole",
     "Effect": "Deny",
     "Principal": "*",
     "Action": "s3:GetObject",
     "Resource": "arn:aws:s3:::warzone.battlespacex.com/pages/index.html",
     "Condition": {
       "ArnNotEquals": {
         "aws:PrincipalArn": "arn:aws:iam::039106102647:role/REPLACE_WITH_EXISTING_EC2_API_ROLE"
       }
     }
   }
   ```

   Keep the API role's explicit IAM allow for this single key. Preserve existing authenticated/public delivery of approved static objects. Use the desktop application's normal PutObject permissions, private ACL behavior, and HTML MIME mapping. Before deploying the backend, upload the matching existing `production/pages/index.html` at its normal key after its assets are available. Confirm the API role can read it, and verify anonymous S3 REST/website URLs, CloudFront aliases and distribution hostnames, every alternate origin/web root, and non-API callers cannot retrieve the HTML. Check that the desktop tool can overwrite this key without a GetObject/HeadObject prerequisite. Abort if any bypass works or the tool cannot upload with the read denial retained. Keep old versions denied.
3. Commit and push the reviewed API change. On EC2, pull it with the existing backend workflow and set only the following values in the existing private API settings. Keep the previous STRATOPS_ENTRY_DOCUMENT path available. Restart only warzone-api under its usual identity. Verify the existing gateway probe against the exact uploaded hash, then browser-test onboarding, guest and member entry, the mobile restriction, and anonymous denial. The S3 reader starts only after entry approval. Other API routes, cookies, newsletter, audience administration and billing flags are unchanged.

   ```text
   STRATOPS_ENTRY_DOCUMENT_SOURCE=s3
   STRATOPS_ENTRY_S3_OWNER=039106102647
   ```

   ```powershell
   Set-Location 'C:\DX\warzone-recovery'
   $hash = (Get-FileHash -LiteralPath production/pages/index.html -Algorithm SHA256).Hash
   node scripts/check-stratops-public-entry.cjs entry $hash
   ```

   The API reads the fixed S3 key with the expected bucket owner. It coalesces refreshes and holds the validated bytes in memory for up to ten seconds, while every browser response remains no-store. Storage failures return 503 after admission and do not expose another document. There is no automatic fallback to the old file.

## Routine frontend updates

1. Run `npm run build`. Use `npm run build:marketing` for marketing-only changes.
2. Upload the contents of `production/` into the existing app S3 bucket with the desktop tool. Upload assets before HTML, with `pages/index.html` last in the same upload session. If the tool cannot guarantee ordering, upload the folder contents in that order using two selections. Preserve earlier hashed files and Cesium releases. Keep desktop mirroring/deletion and ACL changes off. Serve the entry object as `text/html`. The folder and paths do not change.
3. Upload `public-site/` into the marketing bucket, assets before HTML.
4. Apply the usual invalidation to each changed distribution. No private EC2 copy, release snapshot, journal, or reconciliation is required for routine desktop uploads. Backend updates continue to use Git and a restart of only affected services.

## Rollback

Before migration, keep the verified EC2 private HTML and its referenced S3 assets. To back out of S3 mode, set `STRATOPS_ENTRY_DOCUMENT_SOURCE=file` and restart only warzone-api. Confirm the restored HTML hash and authenticated entry, then restore the original unconditional S3 read deny if retiring the S3 path. Leave the identity and cookie protections in place throughout. After routine uploads, restore the prior approved HTML via the same desktop key after verifying its assets remain present. Preserve old asset keys and keep the bucket read denial in effect.
