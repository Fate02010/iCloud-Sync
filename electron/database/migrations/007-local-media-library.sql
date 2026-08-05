-- Local media lifecycle state for application-managed downloads.
-- Version: 7

ALTER TABLE photo_index ADD COLUMN local_file_status TEXT NOT NULL DEFAULT 'unknown'
  CHECK (local_file_status IN ('unknown', 'available', 'missing'));

ALTER TABLE photo_index ADD COLUMN local_checked_at TEXT;

CREATE INDEX IF NOT EXISTS idx_photo_index_account_local_status
  ON photo_index(account_id, downloaded, local_file_status, taken_at DESC);
