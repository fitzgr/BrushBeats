CREATE TABLE IF NOT EXISTS report_claims (
  report_date TEXT PRIMARY KEY NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('claimed', 'sent')),
  claimed_at TEXT NOT NULL,
  sent_at TEXT
);
