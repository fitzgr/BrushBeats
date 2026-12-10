# BrushBeats

BrushBeats is a full-stack web app that calculates your brushing tempo (BPM), finds songs near that BPM, and embeds playable YouTube videos without leaving the app.

## Stack

- Frontend: React + Vite
- Backend: Node.js + Express
- Integrations:
  - GetSongBPM API (song BPM lookup)
  - YouTube Data API v3 (video matching)

## Project Structure

- frontend: React UI
- backend: Express API and integrations
- .env.example: required environment variables

## Features Implemented

- BPM calculator with configurable:
  - top teeth (8-16)
  - bottom teeth (8-16)
  - section duration (15s or 30s)
- BPM outputs:
  - Raw BPM
  - Search/Music BPM (raw BPM doubled)
- Song discovery endpoint and UI with:
  - BPM tolerance slider
  - keyword filter
- YouTube matching endpoint and embedded iframe player
- Caching for:
  - song BPM queries
  - YouTube lookup results
- Basic API quota and failure handling with graceful fallback
- Bonus: 2-minute brushing timer button

## API Endpoints

- GET /api/bpm?top=16&bottom=16&sectionSeconds=30
- GET /api/songs?bpm=128&tolerance=5&q=dua
- GET /api/youtube?title=Levitating&artist=Dua%20Lipa

## Environment Variables

Copy .env.example to .env at the project root and fill values:

- GETSONGBPM_API_KEY
- GETSONGBPM_BASE_URL (default: https://api.getsongbpm.com)
- YOUTUBE_API_KEY
- PORT (default: 4000)
- ADMIN_WORKSHOP_PASSWORD
- DATABASE_URL
- CLOUD_SYNC_ALLOWED_HOUSEHOLD_IDS (comma-separated list of household ids allowed to use cloud sync/readback)
- VITE_GA_MEASUREMENT_ID

## Run Locally

1. Install dependencies (already installed if you followed scaffold steps):

```bash
npm install
npm install --prefix backend
npm install --prefix frontend
```

2. Start backend + frontend together:

```bash
npm run dev
```

This starts the backend API on `http://localhost:4000` and the Vite frontend on `http://localhost:5173`.
Because the frontend base path is `/BrushBeats/`, local development should be opened at `http://localhost:5173/BrushBeats/` while the dev server is running.

3. Open:

- Frontend: http://localhost:5173/BrushBeats/
- Backend health: http://localhost:4000/api/health

If `http://localhost:5173/BrushBeats/` does not load, the dev server is not running yet or the combined `npm run dev` process failed to start.

## Translation Workshop

- Open the desktop app and switch into the translation workshop from the header.
- Set `ADMIN_WORKSHOP_PASSWORD` in your local `.env`. The example file uses `brush4you!`.
- Saving locale edits back into the project requires the backend to be running, because write-back is handled by the local Express API.

## Notes

- If API keys are missing or rate limited, song discovery falls back to a local sample list.
- YouTube endpoint returns a warning when YOUTUBE_API_KEY is not configured.

## GitHub Hosting and GetSongBPM URLs

This repo includes a GitHub Pages workflow at [.github/workflows/deploy-frontend.yml](.github/workflows/deploy-frontend.yml).

After pushing to main and enabling Pages (Source: GitHub Actions), your public website URL will be:

- Website URL: https://fitzgr.github.io/BrushBeats/
- Roadmap JSON: https://fitzgr.github.io/BrushBeats/roadmap.json
- Roadmap Markdown: https://fitzgr.github.io/BrushBeats/roadmap.md

BrushBeats includes a visible GetSongBPM attribution/footer link in the app. Use this as your backlink URL for GetSongBPM registration:

- Backlink URL: https://fitzgr.github.io/BrushBeats/#credit

## Deploy Steps (GitHub)

1. Push your code to main.
2. In GitHub repo settings, open Pages and make sure deployment source is GitHub Actions.
3. Wait for the Deploy Frontend to GitHub Pages workflow to complete.
4. Open https://fitzgr.github.io/BrushBeats/ and verify footer attribution is visible.

## Development and Production Environments (GitHub)

`fitzgr/BrushBeats` is the canonical repository for both ChatGPT and local Codex. The separate `fitzgr/BrushBeats-dev` repository is a legacy development source retained for traceability and rollback. During migration, do not move its custom domain until the canonical preview and development backend configuration are validated.

This repo supports a two-branch flow:

- `develop`: development/staging branch
- `main`: production branch

### Branch Flow

1. Create feature branches from `develop`.
2. Open PRs into `develop` for integration testing.
3. Promote to production by opening a PR from `develop` into `main`.

### GitHub Actions

- CI workflow: `.github/workflows/ci.yml`
  - Runs backend tests and frontend build on pushes/PRs to `develop` and `main`.
- Development build workflow: `.github/workflows/build-frontend-dev.yml`
  - Runs on pushes to `develop`.
  - Uses the GitHub `development` environment and uploads a frontend build artifact.
- Production deploy workflow: `.github/workflows/deploy-frontend.yml`
  - Runs on pushes to `main`.
  - Builds with `VITE_BASE_PATH=/` and deploys to GitHub Pages. Cloudflare Pages is the custom-domain deployment platform; its project settings must be verified separately.

### GitHub Secrets / Environments

Add this repository secret in GitHub repo settings:

- `VITE_API_BASE` (example: https://your-backend-domain.example)

Development and CI workflows default to `http://localhost:4000` for frontend builds.

### Local Environment Templates

Use these templates as a starting point:

- `.env.development.example`
- `.env.production.example`

For local development, copy `.env.example` to `.env` and adjust values.

## Production Backend Note

GitHub Pages can host the React frontend but not the Express backend. For production API routes, deploy backend separately (Render, Railway, Fly.io, or similar), then set frontend env:

- VITE_API_BASE=https://your-backend-domain.example

## Cloud Sync Gate

BrushBeats now supports an allowlist-based backend gate for household cloud sync and cloud hydration.

- Free/local households stay local-only in the frontend.
- The backend independently enforces cloud access using `CLOUD_SYNC_ALLOWED_HOUSEHOLD_IDS`.
- If a household id is not in that comma-separated allowlist, `/api/households/:householdId` and `/api/households/:householdId/sync` return `403`.

Example:

- `CLOUD_SYNC_ALLOWED_HOUSEHOLD_IDS=household_10b22295-2bca-430c-8c68-3bf1fedc6946`

## Google Analytics Reporting

BrushBeats relies on GA4 client-side tracking and can use GA-native report sharing/scheduling.

1. The frontend selects the GA4 destination by exact hostname, not a build-time measurement-ID override:
   - `dev.brushbeats.ca` → `G-GH6EXCTYL4` (development; property `567114852`).
   - `brushbeats.ca` → `G-WENBEFTL9J` (production; property `543948567`).
   - Localhost, Cloudflare preview URLs and other unrecognized hosts do not load analytics.
2. Analytics require in-app consent. Approved events include an environment parameter and an explicit destination; page views are sent once per document with sensitive URL components removed. Do not send identifiers, tooth selections, dental profiles, song titles/artists, reminder messages or free-form user content.
3. Use the registered `ga4-admin` MCP connector for authorized monitoring. Production remains read-only; development configuration writes require explicit local approval.
4. Validate the actual deployment, network requests, consent behavior and GA4 event collection before production promotion. The legacy site's existing configuration does not automatically change when a Git branch is reconciled.

### Routine reminder analytics (development)

Commit `de4c47e` adds privacy-safe reminder analytics through the existing consent-gated `trackEvent` path and hostname-selected GA4 destination. On the development host, events are sent to the existing Dev property `567114852` (`G-GH6EXCTYL4`); the reporting API discovers event names dynamically, so the `ga4-admin` MCP required no code, API, configuration, or version change.

- Configuration events: `routine_reminder_settings_opened`, `routine_reminder_added`, `routine_reminder_removed`, `routine_reminder_enabled_changed`, `routine_reminder_frequency_changed`, `routine_reminder_message_set`, `routine_reminder_message_cleared`, and `routine_reminder_saved`.
- Display events: existing `routine_reminders_shown` aggregate (eligible reminders at routine completion), plus `routine_reminder_shown` once per displayed slot per routine and `routine_reminder_completed` when Mark Complete is selected. Configuration events for individual slots and the per-slot display/completion events carry `reminder_number` (1?10); counts distinguish allocated, configured and enabled reminders. Slots are positions, not persistent identifiers. GA4 consent and existing browser-level user reporting apply; no household profile ID is sent. Register event-scoped custom definitions if needed for GA4 reports; this change does not modify property configuration.
- Allowed parameters are limited to aggregate slot/configured/enabled/shown counts, low-cardinality entry point, frequency and reminder-slot categories, and boolean state. Reminder text and schedule times are not sent.
- Before production promotion, verify the canonical Dev deployment, analytics consent behavior, and receipt of these events in the Dev GA4 property. Confirm that no reminder content or schedule values appear in payloads, and confirm the production property remains unchanged. This verification and promotion are outstanding; the `de4c47e` changes are development-only and have not been promoted to production.


## Branded Neon Auth verification-code emails (Dev)

The Dev backend includes a signed webhook handler at `POST /api/webhooks/neon-auth`.
It renders the approved Brush Beats email design, ending with
*"Brush to the beat. Smile to the rhythm."*, and sends through the Resend API.
It supports sign-up verification, sign-in OTPs and password-reset OTPs with distinct subjects.
OTP codes are generated by Neon Auth; the backend never generates or saves them.

**Important: the handler being deployed does not change current email delivery.**
Neon's `send.otp` webhook must be enabled only after the Dev Render service is fully
configured and verified. When enabled, Neon **stops sending the built-in email**,
so failing webhook deliveries prevent sign-up verification.

1. In Render, open `brushbeats-dev-api` → Environment. Set
   `NEON_AUTH_BASE_URL` to the Dev Neon Auth base URL in `.env.example`.
   Set `RESEND_API_KEY` to your secret Resend API key (not an SMTP username).
   Resend must authorize the existing sender `accounts@brushbeats.ca`.
   Save and redeploy. **Never put the key in GitHub or a message.**
2. Confirm the Render instance can respond promptly to an HTTPS request. Free
   instances may sleep; a cold start exceeding Neon's 15-second global webhook
   timeout will break email verification. Use an always-on instance for production.
3. In the **Dev** Neon Auth project/branch, open Auth → Configuration → Webhooks.
   Set URL `https://brushbeats-dev-api.onrender.com/api/webhooks/neon-auth`,
   enable *only* event `send.otp`, timeout 10s. Do not enable production yet.
4. Trigger a new verification code through the Dev UI; confirm the branded
   email arrives with a real, usable code and the approved final tagline.
   Test the existing password-reset flow as applicable. If delivery fails,
   immediately disable the webhook in Neon to restore built-in delivery.

The handler checks the Ed25519 detached JWS signature, a five-minute timestamp,
email and code format, and Neon event IDs before sending. It never includes the
code in responses or logs. Resend idempotency keys prevent repeat sends on
retries. Run tests with `npm test --prefix backend`.

**Do not enable this webhook on production Neon Auth without separately deploying
and verifying an always-on production handler and its Resend configuration.**

## License and community contributions

Brush Beats project-owned software is source-available under [PolyForm Noncommercial License 1.0.0](LICENSE) (`PolyForm-Noncommercial-1.0.0`). This is not an OSI-approved open-source license. Personal noncommercial use, forks, modifications and self-hosting are welcome within the license terms. Commercial use outside those terms requires separate written permission from the project owner. The license includes permitted uses by certain institutions; consult the actual license for details.

The official hosted service is available at https://brushbeats.ca. Access to that service is separate from the source-code license. Third-party dependencies, assets and content retain their own terms. See [NOTICE](NOTICE), [CONTRIBUTING.md](CONTRIBUTING.md), [CLA.md](CLA.md), and [TRADEMARK.md](TRADEMARK.md). For commercial licensing, contact the project owner privately through https://github.com/fitzgr.
