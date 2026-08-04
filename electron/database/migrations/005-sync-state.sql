-- Full-library and incremental sync state.
-- Version: 5

CREATE TABLE IF NOT EXISTS sync_profiles (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  target_dir TEXT NOT NULL,
  target_volume_identity TEXT NOT NULL,
  sync_frequency TEXT NOT NULL DEFAULT 'manual'
    CHECK (sync_frequency IN ('manual', 'daily', 'weekly')),
  initial_sync_completed INTEGER NOT NULL DEFAULT 0,
  last_success_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  mode TEXT NOT NULL CHECK (mode IN ('initial', 'incremental', 'overwrite')),
  status TEXT NOT NULL CHECK (status IN (
    'scanning', 'awaiting_confirmation', 'syncing', 'paused',
    'completed', 'partial_failed', 'cancelled'
  )),
  pause_reason TEXT,
  user_paused INTEGER NOT NULL DEFAULT 0,
  target_dir TEXT NOT NULL,
  target_volume_identity TEXT NOT NULL,
  scanned_files INTEGER NOT NULL DEFAULT 0,
  candidate_files INTEGER NOT NULL DEFAULT 0,
  candidate_photos INTEGER NOT NULL DEFAULT 0,
  candidate_videos INTEGER NOT NULL DEFAULT 0,
  estimated_bytes INTEGER NOT NULL DEFAULT 0,
  downloaded_bytes INTEGER NOT NULL DEFAULT 0,
  completed_files INTEGER NOT NULL DEFAULT 0,
  failed_files INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT,
  error_code TEXT,
  error_summary TEXT
);

CREATE TABLE IF NOT EXISTS sync_items (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  remote_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  file_type TEXT NOT NULL CHECK (file_type IN ('photo', 'video')),
  file_size INTEGER NOT NULL DEFAULT 0,
  taken_at TEXT,
  relative_path TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'completed', 'failed')),
  candidate_run_id TEXT REFERENCES sync_runs(id),
  completed_at TEXT,
  last_error_code TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, remote_id)
);

CREATE INDEX IF NOT EXISTS idx_sync_runs_account_status
  ON sync_runs(account_id, status);
CREATE INDEX IF NOT EXISTS idx_sync_items_account_run
  ON sync_items(account_id, candidate_run_id, state);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_items_account_path
  ON sync_items(account_id, relative_path);
