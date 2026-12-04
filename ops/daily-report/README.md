# BrushBeats Daily Operational and Analytics Report

Standalone Cloudflare Worker. It does not ship with or modify either BrushBeats application. The Worker collects aggregate GA4 Data API reports, public GitHub branch and Actions metadata, Cloudflare zone analytics and Pages deployment details (when read access is configured), and current HTTP availability checks. It sends no user IDs, event parameters, URLs beyond the origin, tooth details, reminder text, or music titles/artists.

## Current integration findings

- Canonical source: `fitzgr/BrushBeats`; `main` is intended for production and `develop` for development. At the latest discovery fetch, `origin/main` was `ceac9e9` and `origin/develop` was `b4a03ba`; `develop` had 55 commits not in `main`, while `main` had 4 commits not in `develop`. The app workflows build/deploy from GitHub, but the actual Cloudflare Pages project/domain mapping and successful deployed commit could not be verified without Cloudflare account access. Branch tips must not be described as deployed versions until that mapping is confirmed.
- The app maps `brushbeats.ca` to GA4 property `543948567` / stream `G-WENBEFTL9J`, and `dev.brushbeats.ca` to property `567114852` / stream `G-GH6EXCTYL4`. Both GA4 properties use `America/Toronto`. The GA4 MCP can read the properties/events; it is not available to a standalone Worker and cannot be used as its runtime credential.
- The current GA4 MCP does not expose scheduled email report configuration. This implementation does not call the GA Admin API to change configuration. Check the existing scheduled email under GA4 Reports > Reports snapshot > Share this report > Schedule email before deployment; leave it enabled.
- No Cloudflare or GitHub account-management MCP tool was available in the session. Project names, Pages deployment mappings, zone IDs, account IDs, API permissions and the current Workers/email plan therefore still need dashboard verification. Public GitHub repository metadata is queried without credentials.

## Runtime behavior

- Cloudflare Cron Triggers are UTC-based. The Worker has triggers at 10:00 and 11:00 UTC and runs only when the trigger is 06:00 in `America/Toronto`. This handles EST/EDT transitions without shifting the report. It reports on the prior Toronto calendar day; GA4 dates use the property date timezone and Cloudflare queries use Toronto-local midnight converted to UTC (including 23/25-hour DST days).
- A D1 primary-key insert claims one report per local date atomically. This is an at-most-once guard: if email delivery fails after the claim, the same day is not automatically retried, avoiding duplicate daily email. Check Worker logs and use the authenticated dry run to diagnose before a controlled re-run.
- GA4 results are marked provisional. A successful report with no event rows means zero recorded activity; a failed/missing API is marked unavailable. Zero-start completion rates are shown as not applicable. The Worker requests event names and counts only, never event parameters or user-level data.
- `/health` returns service status. `POST /__test` requires `Authorization: Bearer <REPORT_TEST_TOKEN>` and returns a no-send HTML preview. Optional `?date=YYYY-MM-DD` selects a report date. There is no HTTP route that sends an email.

## Prerequisites and authorization

1. Verify the actual Cloudflare account, the `brushbeats.ca` and `dev.brushbeats.ca` Pages project/deployment mappings, deployment environment names, zone IDs, latest deployed commits, account plan and email sending-domain status. Set `CF_PAGES_PROJECT_PROD`, `CF_PAGES_PROJECT_DEV`, `CF_PAGES_ENV_PROD`, `CF_PAGES_ENV_DEV`, `CF_ZONE_PROD_ID`, `CF_ZONE_DEV_ID`, and `CLOUDFLARE_ACCOUNT_ID` from that verified state. Do not infer a project or deployment environment from its name.
2. Create a Google Cloud service account, enable the Analytics Data API, and grant it **Viewer** access to both GA4 properties. Store the complete service-account JSON as the `GA4_SERVICE_ACCOUNT_JSON` Worker secret. Scope requested by code: `analytics.readonly`. Keep the local `ga4-admin` connection and existing scheduled GA report unchanged.
3. Create a Cloudflare API token with read-only Zone Analytics and Pages project/deployment permissions, restricted to the relevant zones/account. Store as `CLOUDFLARE_API_TOKEN`. Exact permission labels can vary; check current Cloudflare token templates in the account.
4. GitHub API reads are unauthenticated for this public repository. If Actions metadata is private or rate limited, create a fine-grained token with repository Contents (read) and Actions (read) only and store as `GITHUB_TOKEN`.
5. Before enabling email, the user must approve the recipient and this sample. Onboard an email sending domain in Cloudflare Email Service; add and verify the approved destination address, then set `REPORT_FROM` and `REPORT_TO` as Worker secrets. Recipient addresses are never stored in Git.
6. Set random, high-entropy `REPORT_TEST_TOKEN`, `REPORT_FROM`, and `REPORT_TO` as Worker secrets. Never put credentials or recipient addresses in Git. Set the D1 database ID and verified Pages project/zone identifiers in the Worker config or deployment environment.

## Cost

No service has been enabled by this repository. Cloudflare Email Sending can be free on Workers Free when sending only to a verified destination address; arbitrary recipients require Workers Paid. Cloudflare lists Workers Paid at a $5 USD monthly minimum, with 3,000 outbound emails included per month and $0.35 per additional 1,000. D1 is available on Free with 5 million rows read/day, 100,000 rows written/day and 5 GB storage; this service uses only a few database operations per report. Read current [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [Email Service pricing](https://developers.cloudflare.com/email-service/platform/pricing/) before enabling. Daily one-recipient reporting should fit free usage when the destination address is verified. Google Analytics Standard Data API and read-only reporting are expected to have no direct per-report fee, subject to Google quotas and cloud account terms. No Resend account is needed.

## Configure, test and deploy

Run commands from this directory:

```powershell
npm test
npx wrangler d1 create brushbeats-daily-report
# Put the returned database ID into wrangler.jsonc.
npx wrangler d1 execute brushbeats-daily-report --remote --file=./schema.sql
npx wrangler secret put GA4_SERVICE_ACCOUNT_JSON
npx wrangler secret put CLOUDFLARE_API_TOKEN
npx wrangler secret put REPORT_TEST_TOKEN
npx wrangler secret put REPORT_FROM
npx wrangler secret put REPORT_TO
# Add GITHUB_TOKEN only if unauthenticated public GitHub reads are insufficient.
npx wrangler deploy
```

Resource creation and `wrangler deploy` require Cloudflare account authorization. Do not deploy the cron/email configuration until the recipient and sample report are approved and the binding allowlist is set. After the service is deployed, call `POST /__test` with the test token and inspect the rendered report. Once approved, verify Worker cron events at 06:00 Toronto time on the next applicable day. For manual testing, the endpoint always previews and never sends.

## Maintenance

- Review Worker logs for Google OAuth, GA4, Cloudflare Analytics GraphQL, GitHub API, and email errors.
- Keep `REPORT_TIME_ZONE` as an IANA timezone. The dual UTC trigger plus local-time gate must stay aligned if the report time changes.
- Review the GA4 event-name filtering before reporting new custom events. Add only aggregate names/counts that do not disclose identifiers or sensitive dental details.
- Re-check GA4 property IDs/stream hostnames and Cloudflare deployed commits when branch/domain mappings change.
- The report has no analytics write path and does not edit the existing GA4 email schedule.
