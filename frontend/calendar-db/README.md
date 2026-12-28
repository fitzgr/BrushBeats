# Persistent Calendar connection (DEV only)

Cloudflare Pages project `brushbeats`, preview environment, branch `develop`.
The Pages Function rejects any host other than https://dev.brushbeats.ca.
The browser continues to request event data directly from Google, with the
existing read-only scope. No refresh token or OAuth client secret is sent to
browser JavaScript.

Configure these in **Preview** only:
- D1 database binding `CALENDAR_CONNECTIONS` with schema.sql applied.
- Secret `CALENDAR_TOKEN_KEY`: generate 32 cryptographically random bytes as 64 hexadecimal characters. Keep it stable; rotating it invalidates saved connections.
- Secret `GOOGLE_CALENDAR_CLIENT_SECRET`: matching the existing web OAuth client.
- Existing `VITE_GOOGLE_CALENDAR_CLIENT_ID` (runtime and build).

Google OAuth popup code model: authorized JavaScript origin https://dev.brushbeats.ca;
the code exchange uses this exact origin as redirect URI. Configure the matching
authorized redirect URI in the Google OAuth web client if required. Do not add
additional scopes. Do not put the client secret in Git or a VITE_ variable.

Redeploy develop after configuration. With browser storage consent granted, open
Google Calendar agenda, leave Stay connected on this device checked, connect, reload,
and verify the connection remains. Test disconnect, profile switching, denied
consent and revoked Google access. Google's external Testing mode expires
calendar refresh tokens after seven days. The database expires credentials
after 180 days without renewal; expired records are removed on subsequent API calls.
The checkbox stays disabled if any backend configuration is missing.
