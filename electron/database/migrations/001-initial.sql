-- Initial schema for iCloud Sync
-- Version: 001

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  apple_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  status INTEGER NOT NULL DEFAULT 0, -- 0=offline, 1=online, 2=token_expired
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS account_settings (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  download_dir TEXT NOT NULL,
  concurrency INTEGER NOT NULL DEFAULT 3,
  language TEXT NOT NULL DEFAULT 'zh-CN',
  theme TEXT NOT NULL DEFAULT 'auto',
  directory_structure TEXT NOT NULL DEFAULT 'year-month',
  auto_retry INTEGER NOT NULL DEFAULT 1,
  max_retry_attempts INTEGER NOT NULL DEFAULT 3,
  resume_downloads INTEGER NOT NULL DEFAULT 1,
  remember_login INTEGER NOT NULL DEFAULT 0,
  tls_validation INTEGER NOT NULL DEFAULT 1,
  disk_space_warning INTEGER NOT NULL DEFAULT 10,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS albums (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  remote_id TEXT NOT NULL,
  name TEXT NOT NULL,
  photo_count INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'user', -- 'user' or 'smart'
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS photo_index (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  remote_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  file_type TEXT NOT NULL, -- 'photo' or 'video'
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  taken_at TEXT,
  album_id TEXT,
  local_path TEXT,
  checksum TEXT,
  downloaded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS download_tasks (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  total_files INTEGER NOT NULL DEFAULT 0,
  completed_files INTEGER NOT NULL DEFAULT 0,
  failed_files INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  downloaded_bytes INTEGER NOT NULL DEFAULT 0,
  target_dir TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending/running/paused/completed/cancelled
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS download_items (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  photo_index_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending/downloading/completed/failed
  retry_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  local_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (task_id) REFERENCES download_tasks(id) ON DELETE CASCADE,
  FOREIGN KEY (photo_index_id) REFERENCES photo_index(id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_photo_index_account ON photo_index(account_id);
CREATE INDEX IF NOT EXISTS idx_photo_index_account_taken ON photo_index(account_id, taken_at);
CREATE INDEX IF NOT EXISTS idx_photo_index_account_downloaded ON photo_index(account_id, downloaded);
CREATE INDEX IF NOT EXISTS idx_photo_index_album ON photo_index(album_id);
CREATE INDEX IF NOT EXISTS idx_albums_account ON albums(account_id);
CREATE INDEX IF NOT EXISTS idx_download_tasks_account ON download_tasks(account_id);
CREATE INDEX IF NOT EXISTS idx_download_items_task ON download_items(task_id);
CREATE INDEX IF NOT EXISTS idx_download_items_status ON download_items(task_id, status);
CREATE INDEX IF NOT EXISTS idx_account_settings_account ON account_settings(account_id);
