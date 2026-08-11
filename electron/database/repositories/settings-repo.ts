import type Database from 'better-sqlite3'
import { isTheme, type Theme } from '@shared/theme'

export type DownloadDirectoryStructure =
  | 'year'
  | 'year-month'
  | 'year-month-day'
  | 'flat'

export interface SettingsRow {
  id: string
  accountId: string
  downloadDir: string
  directoryStructure: DownloadDirectoryStructure
  concurrency: number
  syncFrequency: 'manual' | 'daily' | 'weekly'
  lastSyncAt: string | null
  theme: Theme
  language: 'zh-CN' | 'en-US'
  createdAt: string
  updatedAt: string
}

export interface SettingsInput {
  downloadDir: string
  directoryStructure?: SettingsRow['directoryStructure']
  concurrency?: number
  syncFrequency?: 'manual' | 'daily' | 'weekly'
  lastSyncAt?: string | null
  theme?: Theme
  language?: 'zh-CN' | 'en-US'
}

interface SettingsDBRow {
  id: string
  account_id: string
  download_dir: string
  directory_structure: string
  concurrency: number
  sync_frequency: string
  last_sync_at: string | null
  theme: string
  language: string
  created_at: string
  updated_at: string
}

function mapSettings(row: SettingsDBRow): SettingsRow {
  return {
    id: row.id,
    accountId: row.account_id,
    downloadDir: row.download_dir,
    directoryStructure: row.directory_structure as SettingsRow['directoryStructure'],
    concurrency: row.concurrency,
    syncFrequency: row.sync_frequency as 'manual' | 'daily' | 'weekly',
    lastSyncAt: row.last_sync_at,
    theme: isTheme(row.theme) ? row.theme : 'system',
    language: row.language as 'zh-CN' | 'en-US',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export class SettingsRepository {
  constructor(private readonly db: Database.Database) {}

  get(accountId: string): SettingsRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM account_settings WHERE account_id = ?')
      .get(accountId) as SettingsDBRow | undefined
    return row ? mapSettings(row) : undefined
  }

  upsert(accountId: string, settings: SettingsInput): void {
    // Use accountId as the primary key id — 1:1 relationship guarantees uniqueness.
    this.db
      .prepare(
        `INSERT INTO account_settings (id, account_id, download_dir, directory_structure, concurrency, sync_frequency, last_sync_at, theme, language)
         VALUES (@id, @account_id, @download_dir, @directory_structure, @concurrency, @sync_frequency, @last_sync_at, @theme, @language)
         ON CONFLICT(account_id) DO UPDATE SET
           download_dir = excluded.download_dir,
           directory_structure = excluded.directory_structure,
           concurrency = excluded.concurrency,
           sync_frequency = excluded.sync_frequency,
           last_sync_at = excluded.last_sync_at,
           theme = excluded.theme,
           language = excluded.language,
           updated_at = datetime('now')`,
      )
      .run({
        id: accountId,
        account_id: accountId,
        download_dir: settings.downloadDir,
        directory_structure: settings.directoryStructure ?? 'year-month',
        concurrency: settings.concurrency ?? 3,
        sync_frequency: settings.syncFrequency ?? 'manual',
        last_sync_at: settings.lastSyncAt ?? null,
        theme: settings.theme ?? 'system',
        language: settings.language ?? 'zh-CN',
      })
  }
}
