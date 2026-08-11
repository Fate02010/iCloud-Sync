import type Database from 'better-sqlite3'
import type {
  CloudLibrarySummary,
  LocalMediaListOptions,
  LocalMediaStatus,
  LocalMediaSummary,
  PaginatedResult,
} from '@shared/ipc-types'

export interface ListOptions {
  page: number
  pageSize: number
  type?: 'photo' | 'video' | 'all'
  albumId?: string
  year?: number
  month?: number
  dateFrom?: string
  dateTo?: string
  includeRemoteDeleted?: boolean
}

export interface PhotoIndexRow {
  id: string
  accountId: string
  remoteId: string
  filename: string
  fileType: 'photo' | 'video'
  mimeType: string
  fileSize: number
  width: number | null
  height: number | null
  takenAt: string | null
  albumId: string | null
  localPath: string | null
  checksum: string | null
  downloaded: boolean
  localFileStatus: LocalMediaStatus
  localCheckedAt: string | null
  remoteDeleted: boolean
  remoteDeletedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface PhotoKeysetCursor {
  takenAt: string | null
  remoteId: string
}

export type KeysetPaginatedResult<T> = PaginatedResult<T> & {
  cursor?: PhotoKeysetCursor
}

export interface PhotoIndexInput {
  id: string
  remoteId: string
  filename: string
  fileType: 'photo' | 'video'
  mimeType: string
  fileSize?: number
  width?: number | null
  height?: number | null
  takenAt?: string | null
  albumId?: string | null
  localPath?: string | null
  checksum?: string | null
  downloaded?: boolean
  remoteDeleted?: boolean
}

interface PhotoDBRow {
  id: string
  account_id: string
  remote_id: string
  filename: string
  file_type: 'photo' | 'video'
  mime_type: string
  file_size: number
  width: number | null
  height: number | null
  taken_at: string | null
  album_id: string | null
  local_path: string | null
  checksum: string | null
  downloaded: number
  local_file_status: LocalMediaStatus
  local_checked_at: string | null
  remote_deleted: number
  remote_deleted_at: string | null
  created_at: string
  updated_at: string
}

interface SummaryDBRow {
  indexed_items: number
  indexed_photos: number
  indexed_videos: number
  downloaded_items: number
  downloaded_bytes: number
}

interface LocalMediaSummaryDBRow {
  available_items: number
  missing_items: number
  available_bytes: number
  last_checked_at: string | null
}

function mapPhoto(row: PhotoDBRow): PhotoIndexRow {
  return {
    id: row.id,
    accountId: row.account_id,
    remoteId: row.remote_id,
    filename: row.filename,
    fileType: row.file_type,
    mimeType: row.mime_type,
    fileSize: row.file_size,
    width: row.width,
    height: row.height,
    takenAt: row.taken_at,
    albumId: row.album_id,
    localPath: row.local_path,
    checksum: row.checksum,
    downloaded: row.downloaded === 1,
    localFileStatus: row.local_file_status,
    localCheckedAt: row.local_checked_at,
    remoteDeleted: row.remote_deleted === 1,
    remoteDeletedAt: row.remote_deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export class PhotoIndexRepository {
  constructor(private readonly db: Database.Database) {}

  upsert(accountId: string, photo: PhotoIndexInput): void {
    this.db
      .prepare(
        `INSERT INTO photo_index (
          id, account_id, remote_id, filename, file_type, mime_type,
          file_size, width, height, taken_at, album_id, local_path,
          checksum, downloaded, remote_deleted, remote_deleted_at
        ) VALUES (
          @id, @account_id, @remote_id, @filename, @file_type, @mime_type,
          @file_size, @width, @height, @taken_at, @album_id, @local_path,
          @checksum, @downloaded, @remote_deleted,
          CASE WHEN @remote_deleted = 1 THEN datetime('now') ELSE NULL END
        )
        ON CONFLICT(account_id, remote_id) DO UPDATE SET
          filename = excluded.filename,
          file_type = excluded.file_type,
          mime_type = excluded.mime_type,
          file_size = excluded.file_size,
          width = excluded.width,
          height = excluded.height,
          taken_at = excluded.taken_at,
          album_id = excluded.album_id,
          checksum = excluded.checksum,
          remote_deleted = excluded.remote_deleted,
          remote_deleted_at = CASE
            WHEN excluded.remote_deleted = 1
              THEN COALESCE(photo_index.remote_deleted_at, excluded.remote_deleted_at)
            ELSE NULL
          END,
          local_path = CASE
            WHEN excluded.downloaded = 1 AND excluded.local_path IS NOT NULL
              THEN excluded.local_path
            ELSE photo_index.local_path
          END,
          downloaded = CASE
            WHEN excluded.downloaded = 1 THEN 1
            ELSE photo_index.downloaded
          END,
          local_file_status = CASE
            WHEN excluded.downloaded = 1 AND excluded.local_path IS NOT NULL
              THEN 'available'
            ELSE photo_index.local_file_status
          END,
          local_checked_at = CASE
            WHEN excluded.downloaded = 1 AND excluded.local_path IS NOT NULL
              THEN datetime('now')
            ELSE photo_index.local_checked_at
          END,
          updated_at = datetime('now')`,
      )
      .run({
        id: photo.id,
        account_id: accountId,
        remote_id: photo.remoteId,
        filename: photo.filename,
        file_type: photo.fileType,
        mime_type: photo.mimeType,
        file_size: photo.fileSize ?? 0,
        width: photo.width ?? null,
        height: photo.height ?? null,
        taken_at: photo.takenAt ?? null,
        album_id: photo.albumId ?? null,
        local_path: photo.localPath ?? null,
        checksum: photo.checksum ?? null,
        downloaded: photo.downloaded ? 1 : 0,
        remote_deleted: photo.remoteDeleted ? 1 : 0,
      })
  }

  upsertAndMarkSeen(
    accountId: string,
    photo: PhotoIndexInput,
    scanId: string,
  ): { firstSeenInScan: boolean } {
    return this.db.transaction(() => {
      const runningLibraryFullScan = this.db.prepare(
        `SELECT 1 FROM catalog_scans
         WHERE id = ? AND account_id = ?
           AND scope_type = 'library' AND scope_id = ''
           AND kind = 'full' AND status = 'running'`,
      ).get(scanId, accountId)
      if (!runningLibraryFullScan) {
        return { firstSeenInScan: false }
      }

      this.upsert(accountId, photo)
      const result = this.db.prepare(
        `UPDATE photo_index
         SET last_seen_full_scan_id = ?, remote_deleted = 0,
             remote_deleted_at = NULL, updated_at = datetime('now')
         WHERE account_id = ? AND remote_id = ?
           AND COALESCE(last_seen_full_scan_id, '') != ?
           AND EXISTS (
             SELECT 1 FROM catalog_scans
             WHERE id = ? AND account_id = ?
               AND scope_type = 'library' AND scope_id = ''
               AND kind = 'full' AND status = 'running'
           )`,
      ).run(scanId, accountId, photo.remoteId, scanId, scanId, accountId)
      return { firstSeenInScan: result.changes === 1 }
    })()
  }

  list(accountId: string, options: ListOptions): PaginatedResult<PhotoIndexRow> {
    const offset = (options.page - 1) * options.pageSize
    const { clause, params } = buildListFilter(accountId, options)
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS total FROM photo_index WHERE ${clause}`)
      .get(...params) as { total: number }
    const rows = this.db
      .prepare(
        `SELECT * FROM photo_index
         WHERE ${clause}
         ORDER BY taken_at DESC, created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, options.pageSize, offset) as PhotoDBRow[]
    const totalPages = countRow.total === 0 ? 1 : Math.ceil(countRow.total / options.pageSize)
    return {
      items: rows.map(mapPhoto),
      total: countRow.total,
      page: options.page,
      pageSize: options.pageSize,
      totalPages,
    }
  }

  listKeyset(
    accountId: string,
    options: ListOptions,
    cursor?: PhotoKeysetCursor,
  ): KeysetPaginatedResult<PhotoIndexRow> {
    const { clause, params } = buildListFilter(accountId, options)
    const keyset = buildKeysetFilter(cursor)
    const allParams = [...params, ...keyset.params]
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS total FROM photo_index WHERE ${clause}`)
      .get(...params) as { total: number }
    const rows = this.db.prepare(
      `SELECT * FROM photo_index
       WHERE ${clause}${keyset.clause}
       ORDER BY taken_at DESC, remote_id DESC
       LIMIT ?`,
    ).all(...allParams, options.pageSize) as PhotoDBRow[]
    const items = rows.map(mapPhoto)
    const last = items.at(-1)
    return {
      items,
      total: countRow.total,
      page: options.page,
      pageSize: options.pageSize,
      totalPages: countRow.total === 0 ? 1 : Math.ceil(countRow.total / options.pageSize),
      cursor: last ? { takenAt: last.takenAt, remoteId: last.remoteId } : undefined,
    }
  }

  summary(accountId: string): CloudLibrarySummary {
    const row = this.db.prepare(
      `SELECT
         COUNT(*) AS indexed_items,
         COALESCE(SUM(CASE WHEN file_type = 'photo' THEN 1 ELSE 0 END), 0) AS indexed_photos,
         COALESCE(SUM(CASE WHEN file_type = 'video' THEN 1 ELSE 0 END), 0) AS indexed_videos,
         COALESCE(SUM(CASE WHEN downloaded = 1 THEN 1 ELSE 0 END), 0) AS downloaded_items,
         COALESCE(SUM(CASE WHEN downloaded = 1 THEN file_size ELSE 0 END), 0) AS downloaded_bytes
       FROM photo_index
       WHERE account_id = ? AND remote_deleted = 0`,
    ).get(accountId) as SummaryDBRow
    return {
      indexedItems: row.indexed_items,
      indexedPhotos: row.indexed_photos,
      indexedVideos: row.indexed_videos,
      downloadedItems: row.downloaded_items,
      downloadedBytes: row.downloaded_bytes,
    }
  }

  listLocalMedia(accountId: string, options: LocalMediaListOptions): PaginatedResult<PhotoIndexRow> {
    const offset = (options.page - 1) * options.pageSize
    const conditions = [
      'account_id = ?',
      'downloaded = 1',
      'local_path IS NOT NULL',
      'remote_deleted = 0',
    ]
    const params: Array<string | number> = [accountId]

    if (options.status && options.status !== 'all') {
      conditions.push('local_file_status = ?')
      params.push(options.status)
    }
    if (options.type && options.type !== 'all') {
      conditions.push('file_type = ?')
      params.push(options.type)
    }
    if (options.dateFrom && options.dateTo) {
      conditions.push('taken_at >= ?')
      conditions.push('taken_at < ?')
      params.push(options.dateFrom, options.dateTo)
    }

    const clause = conditions.join(' AND ')
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS total FROM photo_index WHERE ${clause}`)
      .get(...params) as { total: number }
    const rows = this.db
      .prepare(
        `SELECT * FROM photo_index
         WHERE ${clause}
         ORDER BY taken_at DESC, created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, options.pageSize, offset) as PhotoDBRow[]

    return {
      items: rows.map(mapPhoto),
      total: countRow.total,
      page: options.page,
      pageSize: options.pageSize,
      totalPages: countRow.total === 0 ? 1 : Math.ceil(countRow.total / options.pageSize),
    }
  }

  listDownloadedForVerification(accountId: string, options: Pick<LocalMediaListOptions, 'page' | 'pageSize'>): PaginatedResult<PhotoIndexRow> {
    const offset = (options.page - 1) * options.pageSize
    const count = this.db.prepare(`
      SELECT COUNT(*) AS total FROM photo_index
      WHERE account_id = ? AND downloaded = 1 AND local_path IS NOT NULL
    `).get(accountId) as { total: number }
    const rows = this.db.prepare(`
      SELECT * FROM photo_index
      WHERE account_id = ? AND downloaded = 1 AND local_path IS NOT NULL
      ORDER BY taken_at DESC, created_at DESC, remote_id ASC
      LIMIT ? OFFSET ?
    `).all(accountId, options.pageSize, offset) as PhotoDBRow[]
    return {
      items: rows.map(mapPhoto),
      total: count.total,
      page: options.page,
      pageSize: options.pageSize,
      totalPages: count.total === 0 ? 1 : Math.ceil(count.total / options.pageSize),
    }
  }

  getLocalMediaSummary(accountId: string): LocalMediaSummary {
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN downloaded = 1 AND local_path IS NOT NULL
             AND local_file_status = 'available' AND remote_deleted = 0 THEN 1 ELSE 0 END), 0) AS available_items,
           COALESCE(SUM(CASE WHEN downloaded = 1 AND local_path IS NOT NULL
             AND local_file_status = 'missing' AND remote_deleted = 0 THEN 1 ELSE 0 END), 0) AS missing_items,
           COALESCE(SUM(CASE WHEN downloaded = 1 AND local_path IS NOT NULL
             AND local_file_status = 'available' AND remote_deleted = 0 THEN file_size ELSE 0 END), 0) AS available_bytes,
           MAX(local_checked_at) AS last_checked_at
         FROM photo_index
         WHERE account_id = ? AND downloaded = 1 AND local_path IS NOT NULL AND remote_deleted = 0`,
      )
      .get(accountId) as LocalMediaSummaryDBRow
    return {
      availableItems: row.available_items,
      missingItems: row.missing_items,
      availableBytes: row.available_bytes,
      lastCheckedAt: row.last_checked_at,
    }
  }

  setLocalFileStatus(accountId: string, id: string, status: LocalMediaStatus, checkedAt: string): void {
    this.db
      .prepare(
        `UPDATE photo_index
         SET local_file_status = ?, local_checked_at = ?, updated_at = datetime('now')
         WHERE account_id = ? AND id = ? AND downloaded = 1 AND local_path IS NOT NULL`,
      )
      .run(status, checkedAt, accountId, id)
  }

  setLocalFileStatusByRemoteId(accountId: string, remoteId: string, status: LocalMediaStatus, checkedAt: string): void {
    this.db
      .prepare(
        `UPDATE photo_index
         SET local_file_status = ?, local_checked_at = ?, updated_at = datetime('now')
         WHERE account_id = ? AND remote_id = ? AND downloaded = 1 AND local_path IS NOT NULL`,
      )
      .run(status, checkedAt, accountId, remoteId)
  }

  clearLocalRecord(accountId: string, id: string): void {
    this.db
      .prepare(
        `UPDATE photo_index
         SET downloaded = 0, local_path = NULL, local_file_status = 'unknown',
             local_checked_at = NULL, updated_at = datetime('now')
         WHERE account_id = ? AND id = ?`,
      )
      .run(accountId, id)
  }

  findById(accountId: string, id: string): PhotoIndexRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM photo_index WHERE account_id = ? AND id = ?')
      .get(accountId, id) as PhotoDBRow | undefined
    return row ? mapPhoto(row) : undefined
  }

  findByRemoteId(accountId: string, remoteId: string): PhotoIndexRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM photo_index WHERE account_id = ? AND remote_id = ?')
      .get(accountId, remoteId) as PhotoDBRow | undefined
    return row ? mapPhoto(row) : undefined
  }

  markDownloaded(accountId: string, id: string, localPath: string): void {
    this.db
      .prepare(
        `UPDATE photo_index
         SET downloaded = 1, local_path = ?, local_file_status = 'available',
             local_checked_at = datetime('now'), updated_at = datetime('now')
         WHERE account_id = ? AND id = ?`,
      )
      .run(localPath, accountId, id)
  }

  markDownloadedByRemoteId(accountId: string, remoteId: string, localPath: string): void {
    this.db
      .prepare(
        `UPDATE photo_index
         SET downloaded = 1, local_path = ?, local_file_status = 'available',
             local_checked_at = datetime('now'), updated_at = datetime('now')
         WHERE account_id = ? AND remote_id = ?`,
      )
      .run(localPath, accountId, remoteId)
  }

  markSeenInFullScan(accountId: string, remoteId: string, scanId: string): void {
    this.db.prepare(
      `UPDATE photo_index
       SET last_seen_full_scan_id = ?, updated_at = datetime('now')
       WHERE account_id = ? AND remote_id = ?
         AND EXISTS (
           SELECT 1 FROM catalog_scans
           WHERE id = ? AND account_id = ? AND kind = 'full'
         )`,
    ).run(scanId, accountId, remoteId, scanId, accountId)
  }
}

function buildListFilter(
  accountId: string,
  options: ListOptions,
): { clause: string; params: Array<string | number> } {
  const conditions = ['account_id = ?']
  const params: Array<string | number> = [accountId]

  if (!options.includeRemoteDeleted) {
    conditions.push('remote_deleted = 0')
  }
  if (options.type && options.type !== 'all') {
    conditions.push('file_type = ?')
    params.push(options.type)
  }
  if (options.albumId) {
    conditions.push(
      `(EXISTS (
          SELECT 1 FROM photo_album_memberships memberships
          WHERE memberships.account_id = photo_index.account_id
            AND memberships.photo_remote_id = photo_index.remote_id
            AND memberships.album_remote_id = ?
        ) OR (
          NOT EXISTS (
            SELECT 1 FROM photo_album_memberships memberships
            WHERE memberships.account_id = photo_index.account_id
              AND memberships.photo_remote_id = photo_index.remote_id
          ) AND album_id = ?
        ))`,
    )
    params.push(options.albumId)
    params.push(options.albumId)
  }
  if (options.year !== undefined) {
    conditions.push("strftime('%Y', taken_at) = ?")
    params.push(String(options.year))
  }
  if (options.month !== undefined) {
    conditions.push("strftime('%m', taken_at) = ?")
    params.push(String(options.month).padStart(2, '0'))
  }
  if (options.dateFrom) {
    conditions.push('taken_at >= ?')
    params.push(options.dateFrom)
  }
  if (options.dateTo) {
    conditions.push('taken_at <= ?')
    params.push(options.dateTo)
  }
  return { clause: conditions.join(' AND '), params }
}

function buildKeysetFilter(cursor?: PhotoKeysetCursor): { clause: string; params: string[] } {
  if (!cursor) return { clause: '', params: [] }
  if (cursor.takenAt === null) {
    return {
      clause: ' AND taken_at IS NULL AND remote_id < ?',
      params: [cursor.remoteId],
    }
  }
  return {
    clause: ` AND (
      taken_at < ? OR (taken_at = ? AND remote_id < ?) OR taken_at IS NULL
    )`,
    params: [cursor.takenAt, cursor.takenAt, cursor.remoteId],
  }
}
