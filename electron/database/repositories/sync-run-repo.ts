import type Database from 'better-sqlite3'
import type { SyncMode, SyncRunStatus } from '@electron/modules/sync/sync-types'

export interface SyncRunRow {
  id: string
  accountId: string
  mode: SyncMode
  status: SyncRunStatus
  pauseReason: string | null
  userPaused: boolean
  targetDir: string
  targetVolumeIdentity: string
  scannedFiles: number
  candidateFiles: number
  candidatePhotos: number
  candidateVideos: number
  estimatedBytes: number
  downloadedBytes: number
  completedFiles: number
  failedFiles: number
  startedAt: string
  finishedAt: string | null
  errorCode: string | null
  errorSummary: string | null
}

export interface SyncRunInput {
  id: string
  accountId: string
  mode: SyncMode
  status?: SyncRunStatus
  pauseReason?: string | null
  userPaused?: boolean
  targetDir: string
  targetVolumeIdentity: string
  scannedFiles?: number
  candidateFiles?: number
  candidatePhotos?: number
  candidateVideos?: number
  estimatedBytes?: number
  downloadedBytes?: number
  completedFiles?: number
  failedFiles?: number
  startedAt?: string
}

export interface SyncRunCounterUpdate {
  scannedFiles?: number
  candidateFiles?: number
  candidatePhotos?: number
  candidateVideos?: number
  estimatedBytes?: number
  downloadedBytes?: number
  completedFiles?: number
  failedFiles?: number
}

export interface SyncRunStatusUpdate {
  pauseReason?: string | null
  userPaused?: boolean
  errorCode?: string | null
  errorSummary?: string | null
  finishedAt?: string | null
}

export type SyncRetryClaim =
  | { status: 'claimed'; run: SyncRunRow }
  | { status: 'active' | 'not-found' | 'invalid' }

interface SyncRunDbRow {
  id: string
  account_id: string
  mode: string
  status: string
  pause_reason: string | null
  user_paused: number
  target_dir: string
  target_volume_identity: string
  scanned_files: number
  candidate_files: number
  candidate_photos: number
  candidate_videos: number
  estimated_bytes: number
  downloaded_bytes: number
  completed_files: number
  failed_files: number
  started_at: string
  finished_at: string | null
  error_code: string | null
  error_summary: string | null
}

function mapRun(row: SyncRunDbRow): SyncRunRow {
  return {
    id: row.id,
    accountId: row.account_id,
    mode: row.mode as SyncMode,
    status: row.status as SyncRunStatus,
    pauseReason: row.pause_reason,
    userPaused: row.user_paused === 1,
    targetDir: row.target_dir,
    targetVolumeIdentity: row.target_volume_identity,
    scannedFiles: row.scanned_files,
    candidateFiles: row.candidate_files,
    candidatePhotos: row.candidate_photos,
    candidateVideos: row.candidate_videos,
    estimatedBytes: row.estimated_bytes,
    downloadedBytes: row.downloaded_bytes,
    completedFiles: row.completed_files,
    failedFiles: row.failed_files,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    errorCode: row.error_code,
    errorSummary: row.error_summary,
  }
}

export class SyncRunRepository {
  constructor(private readonly db: Database.Database) {}

  create(input: SyncRunInput): void {
    this.db
      .prepare(
        `INSERT INTO sync_runs (
          id, account_id, mode, status, pause_reason, user_paused,
          target_dir, target_volume_identity, scanned_files, candidate_files,
          candidate_photos, candidate_videos, estimated_bytes, downloaded_bytes,
          completed_files, failed_files, started_at
        ) VALUES (
          @id, @account_id, @mode, @status, @pause_reason, @user_paused,
          @target_dir, @target_volume_identity, @scanned_files, @candidate_files,
          @candidate_photos, @candidate_videos, @estimated_bytes, @downloaded_bytes,
          @completed_files, @failed_files, COALESCE(@started_at, datetime('now'))
        )`,
      )
      .run({
        id: input.id,
        account_id: input.accountId,
        mode: input.mode,
        status: input.status ?? 'scanning',
        pause_reason: input.pauseReason ?? null,
        user_paused: input.userPaused ? 1 : 0,
        target_dir: input.targetDir,
        target_volume_identity: input.targetVolumeIdentity,
        scanned_files: input.scannedFiles ?? 0,
        candidate_files: input.candidateFiles ?? 0,
        candidate_photos: input.candidatePhotos ?? 0,
        candidate_videos: input.candidateVideos ?? 0,
        estimated_bytes: input.estimatedBytes ?? 0,
        downloaded_bytes: input.downloadedBytes ?? 0,
        completed_files: input.completedFiles ?? 0,
        failed_files: input.failedFiles ?? 0,
        started_at: input.startedAt ?? null,
      })
  }

  get(accountId: string, runId: string): SyncRunRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM sync_runs WHERE account_id = ? AND id = ?')
      .get(accountId, runId) as SyncRunDbRow | undefined
    return row ? mapRun(row) : undefined
  }

  findNonTerminal(accountId: string): SyncRunRow | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM sync_runs
         WHERE account_id = ?
           AND status IN ('scanning', 'awaiting_confirmation', 'syncing', 'paused')
         ORDER BY started_at DESC, id DESC
         LIMIT 1`,
      )
      .get(accountId) as SyncRunDbRow | undefined
    return row ? mapRun(row) : undefined
  }

  createIfNoActive(input: SyncRunInput): { run: SyncRunRow; created: boolean } {
    const claim = this.db.transaction(() => {
      const existing = this.findNonTerminal(input.accountId)
      if (existing) return { run: existing, created: false }
      this.create(input)
      const run = this.get(input.accountId, input.id)
      if (!run) throw new Error('sync run creation failed')
      return { run, created: true }
    })
    return claim.immediate()
  }

  claimFailedRetry(accountId: string, runId: string): SyncRetryClaim {
    const claim = this.db.transaction((): SyncRetryClaim => {
      const target = this.get(accountId, runId)
      if (!target) return { status: 'not-found' }
      if (target.status !== 'partial_failed') return { status: 'invalid' }
      if (this.findNonTerminal(accountId)) return { status: 'active' }
      this.db.prepare(`
        UPDATE sync_items
        SET state = 'pending', last_error_code = NULL, retry_count = 0
        WHERE account_id = ? AND candidate_run_id = ? AND state = 'failed'
      `).run(accountId, runId)
      this.db.prepare(`
        UPDATE sync_runs
        SET status = 'syncing', failed_files = 0, pause_reason = NULL,
            user_paused = 0, error_code = NULL, error_summary = NULL
        WHERE account_id = ? AND id = ?
      `).run(accountId, runId)
      const run = this.get(accountId, runId)
      if (!run) throw new Error('sync retry claim failed')
      return { status: 'claimed', run }
    })
    return claim.immediate()
  }

  updateStatus(accountId: string, runId: string, status: SyncRunStatus, update: SyncRunStatusUpdate = {}): void {
    const fields = ['status = @status']
    const params: Record<string, string | number | null> = {
      account_id: accountId,
      run_id: runId,
      status,
    }
    if (update.pauseReason !== undefined) {
      fields.push('pause_reason = @pause_reason')
      params.pause_reason = update.pauseReason
    }
    if (update.userPaused !== undefined) {
      fields.push('user_paused = @user_paused')
      params.user_paused = update.userPaused ? 1 : 0
    }
    if (update.errorCode !== undefined) {
      fields.push('error_code = @error_code')
      params.error_code = update.errorCode
    }
    if (update.errorSummary !== undefined) {
      fields.push('error_summary = @error_summary')
      params.error_summary = update.errorSummary
    }
    if (update.finishedAt !== undefined) {
      fields.push("finished_at = COALESCE(@finished_at, datetime('now'))")
      params.finished_at = update.finishedAt
    }
    this.db
      .prepare(`UPDATE sync_runs SET ${fields.join(', ')} WHERE account_id = @account_id AND id = @run_id`)
      .run(params)
  }

  updateCounters(accountId: string, runId: string, update: SyncRunCounterUpdate): void {
    const fields: string[] = []
    const params: Record<string, number | string> = { account_id: accountId, run_id: runId }
    const columns: Array<[keyof SyncRunCounterUpdate, string]> = [
      ['scannedFiles', 'scanned_files'],
      ['candidateFiles', 'candidate_files'],
      ['candidatePhotos', 'candidate_photos'],
      ['candidateVideos', 'candidate_videos'],
      ['estimatedBytes', 'estimated_bytes'],
      ['downloadedBytes', 'downloaded_bytes'],
      ['completedFiles', 'completed_files'],
      ['failedFiles', 'failed_files'],
    ]
    for (const [key, column] of columns) {
      const value = update[key]
      if (value !== undefined) {
        const parameter = key
        fields.push(`${column} = @${parameter}`)
        params[parameter] = value
      }
    }
    if (fields.length === 0) return
    this.db
      .prepare(`UPDATE sync_runs SET ${fields.join(', ')} WHERE account_id = @account_id AND id = @run_id`)
      .run(params)
  }

  listRecoverable(accountId: string): SyncRunRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM sync_runs
         WHERE account_id = ? AND status IN ('syncing', 'paused') AND user_paused = 0
         ORDER BY started_at`,
      )
      .all(accountId) as SyncRunDbRow[]
    return rows.map(mapRun)
  }
}
