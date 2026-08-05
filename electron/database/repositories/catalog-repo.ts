import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'

export type CatalogScope =
  | { type: 'library' }
  | { type: 'album'; id: string }

export interface CatalogBoundary {
  takenAt: string
  remoteId: string
}

export interface CatalogScanInput {
  id?: string
  accountId: string
  scope: CatalogScope
  kind: 'full' | 'incremental'
  cursor?: string
  boundary?: CatalogBoundary
}

export interface CatalogProgress {
  cursor?: string
  scanned: number
  indexed: number
}

export interface CatalogState {
  id: string
  accountId: string
  scope: CatalogScope
  kind: 'full' | 'incremental'
  status: 'running' | 'completed' | 'failed'
  cursor: string | null
  boundary: CatalogBoundary | null
  scanned: number
  indexed: number
  errorCode: string | null
  startedAt: string
  completedAt: string | null
}

interface CatalogStateRow {
  id: string
  account_id: string
  scope_type: 'library' | 'album'
  scope_id: string
  kind: 'full' | 'incremental'
  status: 'running' | 'completed' | 'failed'
  cursor: string | null
  boundary_taken_at: string | null
  boundary_remote_id: string | null
  scanned_count: number
  indexed_count: number
  error_code: string | null
  started_at: string
  completed_at: string | null
}

export class CatalogRepository {
  constructor(private readonly db: Database.Database) {}

  getState(accountId: string, scope: CatalogScope): CatalogState | undefined {
    const row = this.db.prepare(
      `SELECT * FROM catalog_scans
       WHERE account_id = ? AND scope_type = ? AND scope_id = ?
       ORDER BY started_at DESC, rowid DESC
       LIMIT 1`,
    ).get(accountId, scope.type, scopeId(scope)) as CatalogStateRow | undefined
    return row ? mapCatalogState(row) : undefined
  }

  startScan(input: CatalogScanInput): string {
    const id = input.id ?? randomUUID()
    this.db.prepare(
      `INSERT INTO catalog_scans (
         id, account_id, scope_type, scope_id, kind, status, cursor,
         boundary_taken_at, boundary_remote_id
       ) VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?)`,
    ).run(
      id,
      input.accountId,
      input.scope.type,
      scopeId(input.scope),
      input.kind,
      input.cursor ?? null,
      input.boundary?.takenAt ?? null,
      input.boundary?.remoteId ?? null,
    )
    return id
  }

  updateProgress(accountId: string, scanId: string, progress: CatalogProgress): void {
    this.db.prepare(
      `UPDATE catalog_scans
       SET cursor = ?, scanned_count = ?, indexed_count = ?
       WHERE account_id = ? AND id = ? AND status = 'running'`,
    ).run(progress.cursor ?? null, progress.scanned, progress.indexed, accountId, scanId)
  }

  completeScan(accountId: string, scanId: string): void {
    this.db.prepare(
      `UPDATE catalog_scans
       SET status = 'completed', completed_at = datetime('now'), error_code = NULL
       WHERE account_id = ? AND id = ? AND status = 'running'`,
    ).run(accountId, scanId)
  }

  failScan(accountId: string, scanId: string, errorCode: string): void {
    this.db.prepare(
      `UPDATE catalog_scans
       SET status = 'failed', error_code = ?
       WHERE account_id = ? AND id = ? AND status = 'running'`,
    ).run(errorCode, accountId, scanId)
  }

  upsertMembership(accountId: string, photoRemoteId: string, albumRemoteId: string, scanId?: string): void {
    this.db.prepare(
      `INSERT INTO photo_album_memberships (
         account_id, photo_remote_id, album_remote_id, last_seen_scan_id
       ) VALUES (?, ?, ?, CASE WHEN EXISTS (
         SELECT 1 FROM catalog_scans
         WHERE id = ? AND account_id = ?
       ) THEN ? END)
       ON CONFLICT(account_id, photo_remote_id, album_remote_id) DO UPDATE SET
         last_seen_scan_id = excluded.last_seen_scan_id,
         updated_at = datetime('now')`,
    ).run(accountId, photoRemoteId, albumRemoteId, scanId ?? null, accountId, scanId ?? null)
  }

  listMembershipPhotoIds(accountId: string, albumRemoteId: string): Set<string> {
    const rows = this.db.prepare(
      `SELECT photo_remote_id FROM photo_album_memberships
       WHERE account_id = ? AND album_remote_id = ?`,
    ).all(accountId, albumRemoteId) as Array<{ photo_remote_id: string }>
    return new Set(rows.map(row => row.photo_remote_id))
  }
}

function scopeId(scope: CatalogScope): string {
  return scope.type === 'album' ? scope.id : ''
}

function mapCatalogState(row: CatalogStateRow): CatalogState {
  return {
    id: row.id,
    accountId: row.account_id,
    scope: row.scope_type === 'album' ? { type: 'album', id: row.scope_id } : { type: 'library' },
    kind: row.kind,
    status: row.status,
    cursor: row.cursor,
    boundary: row.boundary_taken_at && row.boundary_remote_id
      ? { takenAt: row.boundary_taken_at, remoteId: row.boundary_remote_id }
      : null,
    scanned: row.scanned_count,
    indexed: row.indexed_count,
    errorCode: row.error_code,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  }
}
