# Brush Beats repository instructions

## Source of truth and synchronization

- The canonical repository is `fitzgr/BrushBeats`. Use `origin`; do not push new work to the legacy `BrushBeats-dev` repository.
- Before development, verify repository, current branch and clean working tree; fetch origin and use fast-forward-only synchronization with the intended branch. Report conflicts, divergence or existing local work instead of resetting or force-pushing.
- Work on `develop` or a feature branch targeting `develop`. The `main` branch is production. Never modify, merge into or deploy production without explicit user approval.
- Run relevant frontend/backend tests and the frontend build; review changes, update development history, commit and push, and verify remote commit and deployment status. Preserve existing functionality and all user work.
- Preserve the legacy development history archive; generated history should reflect the deployed branch. Never overwrite unrelated local environment settings.

## Deployment

- Intended mapping: `develop` → `dev.brushbeats.ca`; `main` → `brushbeats.ca`.
- Until the domain migration is verified, the old Pages project may still serve development. Confirm the actual Cloudflare project, branch, domain, commit, backend and auth configuration before claiming a deployment is live.
- Keep development and production backend/API, authentication and environment settings isolated. Do not move domains or change production settings as an incidental development task.

## Google Analytics

- Development: property 567114852, measurement ID G-GH6EXCTYL4.
- Production: property 543948567, measurement ID G-WENBEFTL9J.
- Select analytics destination only by recognized hostname; no collection on local/unknown/preview hosts. Honor analytics consent, prevent duplicate page views and never send personal identifiers, tooth-specific or other sensitive dental data, reminder content, music titles/artists, or private URL components.
- Use the registered local `ga4-admin` MCP where available. GA4 production configuration remains read-only. Development write operations require a reviewed preview and explicit human approval. Do not store secrets, tokens, approval records or private analytics exports in Git.
