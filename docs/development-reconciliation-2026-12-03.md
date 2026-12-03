# Development repository reconciliation — 2026-12-03

## Pinned sources

| Source | Commit | Role |
|---|---|---|
| fitzgr/BrushBeats-dev main | `62f478c1b545432e22686b6a680117616ef28129` | Most recent deployed development application |
| fitzgr/BrushBeats develop | `6f11ed727940424d95929e7131d91677e2692a25` | Canonical analytics changes |
| fitzgr/BrushBeats main | `23723cfaadb6615728a25a83fa55c5d6771c678b` | Production baseline and canonical deployment configuration |

The source tree keeps every legacy development file, including the current flossing guide, flossing-to-brushing transition, playback/replay, five personalized after-brushing reminders, account/household features, migrations, tests and localized strings. The older canonical develop-only WaterFlossingGuide and waterFlossing helpers are not reintroduced because the newer deployed development flow supersedes them; their prior commit history remains available. Canonical production-only CNAME and email-icon assets and the production deployment workflow are retained. Production is not being released or changed.

The newer development analytics sanitizer is combined with canonical hostname-based routing and stricter event/parameter allowlists. Actual application call sites no longer pass identifiers, tooth selection events or song metadata; generic consented brushing/flossing start and completion events remain. Explicit page-view collection is restricted to one per document. URL paths, query strings and fragments are not included in the explicit analytics page-view payload. This can reduce detailed attribution; no arbitrary URL information is restored.

Version history carries 463 original development commit records and eight canonical development commit records, deduplicated by SHA. The legacy archive retains provenance even when a full canonical checkout lacks those commit objects. The generator preserves unrelated local environment values and refreshes history even if `.env.local` is unwritable.

## Validation gates before domain cutover

- Verify the GitHub CI backend tests, frontend tests and frontend build for the reconciliation pull request.
- Merge only into `develop` after verification; do not merge into `main`.
- Verify Cloudflare's canonical `develop` preview includes the combined source, correct development API and Neon Auth URLs, with no production backend access. Unknown preview hostnames intentionally have no GA4 tracking.
- Manually verify brushing, flossing, transition, reminders, playback and household setup in the preview.
- Only after the preview is ready, migrate `dev.brushbeats.ca` from the legacy Pages project to the canonical branch preview. Retain the legacy repository/project until the new domain is verified.
- Verify consent, the development measurement ID, explicit page-view behavior and test event receipt in GA4; production must remain untouched.
- Do not treat source-tree verification or an automatic preview build as proof that the custom domain has been migrated.
