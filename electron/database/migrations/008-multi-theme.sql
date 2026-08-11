-- Expand the persisted appearance choices while preserving account settings.
-- Version: 8

CREATE TABLE account_settings_multi_theme (
  id                  TEXT PRIMARY KEY,
  account_id          TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  download_dir        TEXT NOT NULL,
  concurrency         INTEGER NOT NULL DEFAULT 3 CHECK (concurrency BETWEEN 1 AND 5),
  sync_frequency      TEXT NOT NULL DEFAULT 'manual'
                      CHECK (sync_frequency IN ('manual','daily','weekly')),
  last_sync_at        TEXT,
  theme               TEXT NOT NULL DEFAULT 'system'
                      CHECK (theme IN (
                        'system','light','dark','aurora',
                        'midnight','frost','forest','sakura'
                      )),
  language            TEXT NOT NULL DEFAULT 'zh-CN'
                      CHECK (language IN ('zh-CN','en-US')),
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
  directory_structure TEXT NOT NULL DEFAULT 'year-month'
                      CHECK (directory_structure IN (
                        'year','year-month','year-month-day','flat'
                      ))
);

INSERT INTO account_settings_multi_theme (
  id, account_id, download_dir, concurrency, sync_frequency,
  last_sync_at, theme, language, created_at, updated_at,
  directory_structure
)
SELECT
  id, account_id, download_dir, concurrency, sync_frequency,
  last_sync_at, theme, language, created_at, updated_at,
  directory_structure
FROM account_settings;

DROP TABLE account_settings;
ALTER TABLE account_settings_multi_theme RENAME TO account_settings;
