-- Encrypted session storage. Values are encrypted by Electron safeStorage before persistence.
CREATE TABLE IF NOT EXISTS encrypted_secrets (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
