-- Persistent state for resumable cloud catalog scans.
-- Version: 6

CREATE TABLE IF NOT EXISTS catalog_scans (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('library', 'album')),
  scope_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('full', 'incremental')),
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  cursor TEXT,
  boundary_taken_at TEXT,
  boundary_remote_id TEXT,
  scanned_count INTEGER NOT NULL DEFAULT 0,
  indexed_count INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_catalog_scans_account_scope_status
  ON catalog_scans(account_id, scope_type, scope_id, status, started_at DESC);

CREATE TABLE IF NOT EXISTS photo_album_memberships (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  photo_remote_id TEXT NOT NULL,
  album_remote_id TEXT NOT NULL,
  last_seen_scan_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (account_id, photo_remote_id, album_remote_id)
);

CREATE INDEX IF NOT EXISTS idx_photo_album_memberships_account_album
  ON photo_album_memberships(account_id, album_remote_id, photo_remote_id);

ALTER TABLE photo_index ADD COLUMN last_seen_full_scan_id TEXT;

CREATE INDEX IF NOT EXISTS idx_photo_index_account_deleted_taken_remote
  ON photo_index(account_id, remote_deleted, taken_at DESC, remote_id DESC);
