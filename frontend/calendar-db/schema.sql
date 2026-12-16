CREATE TABLE IF NOT EXISTS calendar_connections (
  session_key TEXT PRIMARY KEY,
  encrypted TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS calendar_connections_expiry ON calendar_connections(expires_at);
