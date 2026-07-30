-- Initial schema for iCloud Sync
-- Version: 1
-- Source: docs/详细功能设计文档.md §13.1, §13.2

-- Accounts table
CREATE TABLE IF NOT EXISTS accounts (
  id           TEXT PRIMARY KEY,
  apple_id     TEXT NOT NULL UNIQUE,
  display_name TEXT,
  avatar_url   TEXT,
  status       INTEGER NOT NULL DEFAULT 1, -- 0=offline, 1=online, 2=token_expired
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Account settings table (1:1 with accounts)
CREATE TABLE IF NOT EXISTS account_settings (
  id             TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  download_dir   TEXT NOT NULL,
  concurrency    INTEGER NOT NULL DEFAULT 3 CHECK (concurrency BETWEEN 1 AND 5),
  sync_frequency TEXT NOT NULL DEFAULT 'manual' CHECK (sync_frequency IN ('manual','daily','weekly')),
  last_sync_at   TEXT,
  theme          TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('light','dark','system')),
  language       TEXT NOT NULL DEFAULT 'zh-CN' CHECK (language IN ('zh-CN','en-US')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Photo index table
CREATE TABLE IF NOT EXISTS photo_index (
  id             TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL REFERENCES accounts(id),
  remote_id      TEXT NOT NULL,
  filename       TEXT NOT NULL,
  file_type      TEXT NOT NULL CHECK (file_type IN ('photo','video')),
  mime_type      TEXT NOT NULL,
  file_size      INTEGER NOT NULL DEFAULT 0,
  width          INTEGER,
  height         INTEGER,
  taken_at       TEXT,
  album_id       TEXT,
  local_path     TEXT,
  checksum       TEXT,
  downloaded     INTEGER NOT NULL DEFAULT 0,
  remote_deleted INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(account_id, remote_id)
);

-- Albums table
CREATE TABLE IF NOT EXISTS albums (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id),
  remote_id   TEXT NOT NULL,
  name        TEXT NOT NULL,
  photo_count INTEGER NOT NULL DEFAULT 0,
  source      TEXT NOT NULL DEFAULT 'user', -- 'user' or 'smart'
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(account_id, remote_id)
);

-- Download tasks table
CREATE TABLE IF NOT EXISTS download_tasks (
  id               TEXT PRIMARY KEY,
  account_id       TEXT NOT NULL REFERENCES accounts(id),
  total_files      INTEGER NOT NULL DEFAULT 0,
  completed_files  INTEGER NOT NULL DEFAULT 0,
  failed_files     INTEGER NOT NULL DEFAULT 0,
  total_bytes      INTEGER NOT NULL DEFAULT 0,
  downloaded_bytes INTEGER NOT NULL DEFAULT 0,
  target_dir       TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','running','paused','completed','cancelled')),
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Download items table
CREATE TABLE IF NOT EXISTS download_items (
  id             TEXT PRIMARY KEY,
  task_id        TEXT NOT NULL REFERENCES download_tasks(id),
  photo_index_id TEXT NOT NULL REFERENCES photo_index(id),
  status         TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','downloading','completed','failed')),
  retry_count    INTEGER NOT NULL DEFAULT 0,
  error_message  TEXT,
  local_path     TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Global settings table (not account-scoped; holds schema_version etc.)
CREATE TABLE IF NOT EXISTS global_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Indexes (design doc §13.2)
CREATE INDEX IF NOT EXISTS idx_photo_index_account_taken     ON photo_index(account_id, taken_at DESC);
CREATE INDEX IF NOT EXISTS idx_photo_index_account_downloaded ON photo_index(account_id, downloaded);
CREATE INDEX IF NOT EXISTS idx_photo_index_account_album     ON photo_index(account_id, album_id);
CREATE INDEX IF NOT EXISTS idx_download_tasks_account_status ON download_tasks(account_id, status);
CREATE INDEX IF NOT EXISTS idx_download_items_task_status    ON download_items(task_id, status);
