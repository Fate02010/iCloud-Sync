import type Database from 'better-sqlite3'
import type { SyncItemState } from '@electron/modules/sync/sync-types'
import type { BackupSummary } from '@shared/ipc-types'

export interface SyncItemRow {
  accountId: string
  remoteId: string
  filename: string
  fileType: 'photo' | 'video'
  fileSize: number
  takenAt: string | null
  relativePath: string
  state: SyncItemState
  candidateRunId: string | null
  completedAt: string | null
  lastErrorCode: string | null
  retryCount: number
}

export interface SyncItemInput {
  remoteId: string
  filename: string
  fileType: 'photo' | 'video'
  fileSize?: number
  takenAt?: string | null
  relativePath: string
  state?: SyncItemState | null
  candidateRunId?: string | null
}

interface SyncItemDbRow {
  account_id: string
  remote_id: string
  filename: string
  file_type: 'photo' | 'video'
  file_size: number
  taken_at: string | null
  relative_path: string
  state: string
  candidate_run_id: string | null
  completed_at: string | null
  last_error_code: string | null
  retry_count: number
}

interface BackupSummaryDbRow {
  icloud_current_items: number
  backed_up_current_items: number
  retained_remote_deleted_items: number
  pending_items: number
  failed_items: number
  last_checked_at: string | null
}

function mapItem(row: SyncItemDbRow): SyncItemRow {
  return {
    accountId: row.account_id,
    remoteId: row.remote_id,
    filename: row.filename,
    fileType: row.file_type,
    fileSize: row.file_size,
    takenAt: row.taken_at,
    relativePath: row.relative_path,
    state: row.state as SyncItemState,
    candidateRunId: row.candidate_run_id,
    completedAt: row.completed_at,
    lastErrorCode: row.last_error_code,
    retryCount: row.retry_count,
  }
}

export class SyncItemRepository {
  constructor(private readonly db: Database.Database) {}

  get(accountId: string, remoteId: string): SyncItemRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM sync_items WHERE account_id = ? AND remote_id = ?')
      .get(accountId, remoteId) as SyncItemDbRow | undefined
    return row ? mapItem(row) : undefined
  }

  getBackupSummary(accountId: string): BackupSummary {
    const row = this.db.prepare(`
      SELECT
        COUNT(CASE WHEN photo.remote_deleted = 0 THEN 1 END) AS icloud_current_items,
        COUNT(CASE WHEN photo.remote_deleted = 0 AND photo.downloaded = 1
          AND photo.local_file_status = 'available' THEN 1 END) AS backed_up_current_items,
        COUNT(CASE WHEN photo.remote_deleted = 1 AND photo.downloaded = 1
          AND photo.local_file_status = 'available' THEN 1 END) AS retained_remote_deleted_items,
        COUNT(CASE WHEN photo.remote_deleted = 0 AND item.state = 'pending' THEN 1 END) AS pending_items,
        COUNT(CASE WHEN photo.remote_deleted = 0 AND item.state = 'failed' THEN 1 END) AS failed_items,
        MAX(photo.local_checked_at) AS last_checked_at
      FROM photo_index photo
      LEFT JOIN sync_items item
        ON item.account_id = photo.account_id AND item.remote_id = photo.remote_id
      WHERE photo.account_id = ?
    `).get(accountId) as BackupSummaryDbRow
    return {
      icloudCurrentItems: row.icloud_current_items,
      backedUpCurrentItems: row.backed_up_current_items,
      retainedRemoteDeletedItems: row.retained_remote_deleted_items,
      pendingItems: row.pending_items,
      failedItems: row.failed_items,
      lastCheckedAt: row.last_checked_at,
    }
  }

  upsertScanned(accountId: string, item: SyncItemInput): void {
    if (item.candidateRunId) {
      const run = this.db
        .prepare('SELECT 1 FROM sync_runs WHERE account_id = ? AND id = ?')
        .get(accountId, item.candidateRunId)
      if (!run) {
        throw new Error(`Sync run ${item.candidateRunId} does not belong to account ${accountId}`)
      }
    }
    this.db
      .prepare(
        `INSERT INTO sync_items (
          account_id, remote_id, filename, file_type, file_size, taken_at,
          relative_path, state, candidate_run_id
        ) VALUES (
          @account_id, @remote_id, @filename, @file_type, @file_size, @taken_at,
          @relative_path, @state, @candidate_run_id
        )
        ON CONFLICT(account_id, remote_id) DO UPDATE SET
          filename = excluded.filename,
          file_type = excluded.file_type,
          file_size = excluded.file_size,
          taken_at = excluded.taken_at,
          state = CASE WHEN @state IS NULL THEN sync_items.state ELSE excluded.state END,
          candidate_run_id = excluded.candidate_run_id,
          completed_at = CASE WHEN @state = 'pending' THEN NULL ELSE sync_items.completed_at END,
          last_error_code = CASE WHEN @state = 'pending' THEN NULL ELSE sync_items.last_error_code END,
          retry_count = CASE WHEN @state = 'pending' THEN 0 ELSE sync_items.retry_count END`,
      )
      .run({
        account_id: accountId,
        remote_id: item.remoteId,
        filename: item.filename,
        file_type: item.fileType,
        file_size: item.fileSize ?? 0,
        taken_at: item.takenAt ?? null,
        relative_path: item.relativePath,
        state: item.state ?? null,
        candidate_run_id: item.candidateRunId ?? null,
      })
  }

  listForRun(accountId: string, runId: string): SyncItemRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM sync_items
         WHERE account_id = ? AND candidate_run_id = ?
         ORDER BY relative_path, remote_id`,
      )
      .all(accountId, runId) as SyncItemDbRow[]
    return rows.map(mapItem)
  }

  listPendingByRun(accountId: string, runId: string, limit: number): SyncItemRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM sync_items
         WHERE account_id = ? AND candidate_run_id = ? AND state = 'pending'
         ORDER BY relative_path, remote_id
         LIMIT ?`,
      )
      .all(accountId, runId, limit) as SyncItemDbRow[]
    return rows.map(mapItem)
  }

  listPendingByRemoteIds(accountId: string, runId: string, remoteIds: string[]): SyncItemRow[] {
    if (remoteIds.length === 0) return []
    const placeholders = remoteIds.map(() => '?').join(', ')
    const rows = this.db
      .prepare(
        `SELECT * FROM sync_items
         WHERE account_id = ? AND candidate_run_id = ?
           AND state = 'pending' AND remote_id IN (${placeholders})
         ORDER BY relative_path, remote_id`,
      )
      .all(accountId, runId, ...remoteIds) as SyncItemDbRow[]
    return rows.map(mapItem)
  }

  listRelativePaths(accountId: string): string[] {
    const rows = this.db
      .prepare('SELECT relative_path FROM sync_items WHERE account_id = ?')
      .all(accountId) as Array<{ relative_path: string }>
    return rows.map(row => row.relative_path)
  }

  markCompleted(accountId: string, remoteId: string, completedAt: string): void {
    this.db
      .prepare(
        `UPDATE sync_items
         SET state = 'completed', completed_at = ?, last_error_code = NULL
         WHERE account_id = ? AND remote_id = ?`,
      )
      .run(completedAt, accountId, remoteId)
  }

  completeTransfer(accountId: string, remoteId: string, localPath: string, completedAt: string): void {
    this.db.transaction(() => {
      const photo = this.db.prepare(`
        UPDATE photo_index
        SET downloaded = 1, local_path = ?, local_file_status = 'available',
            local_checked_at = ?, updated_at = datetime('now')
        WHERE account_id = ? AND remote_id = ?
      `).run(localPath, completedAt, accountId, remoteId)
      if (photo.changes !== 1) throw new Error('sync transfer photo is missing')
      const item = this.db.prepare(`
        UPDATE sync_items
        SET state = 'completed', completed_at = ?, last_error_code = NULL
        WHERE account_id = ? AND remote_id = ?
      `).run(completedAt, accountId, remoteId)
      if (item.changes !== 1) throw new Error('sync transfer item is missing')
    })()
  }

  markFailed(accountId: string, remoteId: string, errorCode: string, retryCount: number): void {
    this.db
      .prepare(
        `UPDATE sync_items
         SET state = 'failed', last_error_code = ?, retry_count = ?, completed_at = NULL
         WHERE account_id = ? AND remote_id = ?`,
      )
      .run(errorCode, retryCount, accountId, remoteId)
  }

  resetFailed(accountId: string, runId: string): void {
    this.db
      .prepare(
        `UPDATE sync_items
         SET state = 'pending', last_error_code = NULL, retry_count = 0
         WHERE account_id = ? AND candidate_run_id = ? AND state = 'failed'`,
      )
      .run(accountId, runId)
  }
}
