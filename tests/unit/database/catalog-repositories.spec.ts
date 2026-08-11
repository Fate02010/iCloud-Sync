import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runMigrations } from '@electron/database/migrations/run-migrations'
import { AccountRepository } from '@electron/database/repositories/account-repo'
import { CatalogRepository } from '@electron/database/repositories/catalog-repo'
import { PhotoIndexRepository } from '@electron/database/repositories/photo-index-repo'

const ACCOUNT_A = 'account-a'
const ACCOUNT_B = 'account-b'

describe('catalog repositories', () => {
  let tmpDir: string
  let db: Database.Database
  let catalog: CatalogRepository
  let photos: PhotoIndexRepository

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-sync-catalog-'))
    db = new Database(join(tmpDir, 'test.db'))
    db.pragma('foreign_keys = ON')
    runMigrations(db)
    const accounts = new AccountRepository(db)
    accounts.insert({ id: ACCOUNT_A, appleId: 'a@icloud.com', displayName: 'A', status: 1 })
    accounts.insert({ id: ACCOUNT_B, appleId: 'b@icloud.com', displayName: 'B', status: 1 })
    catalog = new CatalogRepository(db)
    photos = new PhotoIndexRepository(db)
  })

  afterEach(() => {
    db.close()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  test('keeps scan state and progress inside its account', () => {
    const scanId = catalog.startScan({
      id: 'scan-a',
      accountId: ACCOUNT_A,
      scope: { type: 'library' },
      kind: 'full',
      cursor: 'page-1',
      boundary: { takenAt: '2025-01-01T00:00:00.000Z', remoteId: 'photo-100' },
    })
    catalog.updateProgress(ACCOUNT_A, scanId, { cursor: 'page-2', scanned: 20, indexed: 18 })
    catalog.completeScan(ACCOUNT_B, scanId)

    expect(catalog.getState(ACCOUNT_A, { type: 'library' })).toMatchObject({
      id: 'scan-a',
      status: 'running',
      cursor: 'page-2',
      scanned: 20,
      indexed: 18,
      boundary: { takenAt: '2025-01-01T00:00:00.000Z', remoteId: 'photo-100' },
    })
    expect(catalog.getState(ACCOUNT_B, { type: 'library' })).toBeUndefined()

    catalog.completeScan(ACCOUNT_A, scanId)
    expect(catalog.getState(ACCOUNT_A, { type: 'library' })?.status).toBe('completed')
  })

  test('records failures without completing the scan', () => {
    const scanId = catalog.startScan({
      id: 'scan-a', accountId: ACCOUNT_A, scope: { type: 'album', id: 'album-a' }, kind: 'incremental',
    })
    catalog.failScan(ACCOUNT_A, scanId, 'network_unavailable')

    expect(catalog.getState(ACCOUNT_A, { type: 'album', id: 'album-a' })).toMatchObject({
      status: 'failed', errorCode: 'network_unavailable', completedAt: null,
    })
  })

  test('tracks several album memberships for one photo and isolates accounts', () => {
    catalog.startScan({ id: 'scan-a', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })
    catalog.startScan({ id: 'scan-b', accountId: ACCOUNT_B, scope: { type: 'library' }, kind: 'full' })
    catalog.upsertMembership(ACCOUNT_A, 'photo-1', 'album-1', 'scan-a')
    catalog.upsertMembership(ACCOUNT_A, 'photo-1', 'album-2', 'scan-a')
    catalog.upsertMembership(ACCOUNT_B, 'photo-1', 'album-1', 'scan-b')

    expect(catalog.listMembershipPhotoIds(ACCOUNT_A, 'album-1')).toEqual(new Set(['photo-1']))
    expect(catalog.listMembershipPhotoIds(ACCOUNT_A, 'album-2')).toEqual(new Set(['photo-1']))
    expect(catalog.listMembershipPhotoIds(ACCOUNT_B, 'album-1')).toEqual(new Set(['photo-1']))
  })

  test('does not mutate membership for a scan outside the account boundary', () => {
    catalog.startScan({ id: 'scan-a', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })
    catalog.startScan({ id: 'scan-b', accountId: ACCOUNT_B, scope: { type: 'library' }, kind: 'full' })

    catalog.upsertMembership(ACCOUNT_A, 'photo-1', 'album-1', 'scan-b')
    catalog.upsertMembership(ACCOUNT_A, 'photo-2', 'album-1', 'scan-a')

    const rows = db.prepare(
      'SELECT photo_remote_id, last_seen_scan_id FROM photo_album_memberships WHERE account_id = ? ORDER BY photo_remote_id',
    ).all(ACCOUNT_A)
    expect(rows).toEqual([
      { photo_remote_id: 'photo-2', last_seen_scan_id: 'scan-a' },
    ])
  })

  test('marks a photo as seen only for a full scan owned by its account', () => {
    photos.upsert(ACCOUNT_A, photo('photo-a', 'remote-a', '2024-01-01T00:00:00.000Z'))
    photos.upsert(ACCOUNT_B, photo('photo-b', 'remote-b', '2024-01-01T00:00:00.000Z'))
    catalog.startScan({ id: 'full-a', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })
    catalog.startScan({ id: 'incremental-a', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'incremental' })
    catalog.startScan({ id: 'full-b', accountId: ACCOUNT_B, scope: { type: 'library' }, kind: 'full' })

    photos.markSeenInFullScan(ACCOUNT_A, 'remote-a', 'incremental-a')
    photos.markSeenInFullScan(ACCOUNT_A, 'remote-a', 'full-b')
    expect(lastSeen('photo-a')).toBeNull()

    photos.markSeenInFullScan(ACCOUNT_A, 'remote-a', 'full-a')
    photos.markSeenInFullScan(ACCOUNT_B, 'remote-a', 'full-b')

    expect(lastSeen('photo-a')).toBe('full-a')
    expect(lastSeen('photo-b')).toBeNull()
  })

  test('counts a media identity once per running full scan and clears its tombstone on reappearance', () => {
    catalog.startScan({ id: 'full-a-1', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })
    db.prepare(`
      INSERT INTO photo_index (
        id, account_id, remote_id, filename, file_type, mime_type,
        remote_deleted, remote_deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      'photo-a',
      ACCOUNT_A,
      'remote-a',
      'a.jpg',
      'photo',
      'image/jpeg',
      '2026-08-10T00:00:00.000Z',
    )

    const first = photos.upsertAndMarkSeen(
      ACCOUNT_A,
      photo('provider-id-a', 'remote-a', '2024-01-01T00:00:00.000Z'),
      'full-a-1',
    )
    const repeated = photos.upsertAndMarkSeen(
      ACCOUNT_A,
      photo('provider-id-a', 'remote-a', '2024-01-01T00:00:00.000Z'),
      'full-a-1',
    )
    catalog.completeScan(ACCOUNT_A, 'full-a-1')
    catalog.startScan({ id: 'full-a-2', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })
    const nextScan = photos.upsertAndMarkSeen(
      ACCOUNT_A,
      photo('provider-id-a', 'remote-a', '2024-01-01T00:00:00.000Z'),
      'full-a-2',
    )

    expect(first).toEqual({ firstSeenInScan: true })
    expect(repeated).toEqual({ firstSeenInScan: false })
    expect(nextScan).toEqual({ firstSeenInScan: true })
    expect(photos.findByRemoteId(ACCOUNT_A, 'remote-a')).toMatchObject({
      id: 'photo-a',
      remoteDeleted: false,
      remoteDeletedAt: null,
    })
  })

  test('rejects invalid or non-library full scans before mutating photo state', () => {
    photos.upsert(ACCOUNT_A, photo('photo-a', 'remote-a', '2024-01-01T00:00:00.000Z'))
    db.prepare(`
      UPDATE photo_index
      SET remote_deleted = 1, remote_deleted_at = '2026-08-10T00:00:00.000Z'
      WHERE account_id = ? AND remote_id = ?
    `).run(ACCOUNT_A, 'remote-a')
    catalog.startScan({
      id: 'album-full',
      accountId: ACCOUNT_A,
      scope: { type: 'album', id: 'album-a' },
      kind: 'full',
    })
    catalog.startScan({
      id: 'completed-library',
      accountId: ACCOUNT_A,
      scope: { type: 'library' },
      kind: 'full',
    })
    catalog.completeScan(ACCOUNT_A, 'completed-library')

    expect(photos.upsertAndMarkSeen(
      ACCOUNT_A,
      { ...photo('provider-a', 'remote-a', '2024-01-02T00:00:00.000Z'), filename: 'changed.jpg' },
      'missing-scan',
    )).toEqual({ firstSeenInScan: false })
    expect(photos.upsertAndMarkSeen(
      ACCOUNT_A,
      photo('album-photo', 'album-remote', '2024-01-02T00:00:00.000Z'),
      'album-full',
    )).toEqual({ firstSeenInScan: false })
    expect(photos.upsertAndMarkSeen(
      ACCOUNT_A,
      photo('completed-photo', 'completed-remote', '2024-01-02T00:00:00.000Z'),
      'completed-library',
    )).toEqual({ firstSeenInScan: false })

    expect(photos.findByRemoteId(ACCOUNT_A, 'remote-a')).toMatchObject({
      filename: 'photo-a.jpg',
      remoteDeleted: true,
      remoteDeletedAt: '2026-08-10T00:00:00.000Z',
    })
    expect(photos.findByRemoteId(ACCOUNT_A, 'album-remote')).toBeUndefined()
    expect(photos.findByRemoteId(ACCOUNT_A, 'completed-remote')).toBeUndefined()
  })

  test('timestamps explicit remote deletion and clears the timestamp on reappearance', () => {
    photos.upsert(ACCOUNT_A, {
      ...photo('photo-a', 'remote-a', '2024-01-01T00:00:00.000Z'),
      remoteDeleted: true,
    })

    expect(photos.findByRemoteId(ACCOUNT_A, 'remote-a')).toMatchObject({
      remoteDeleted: true,
      remoteDeletedAt: expect.any(String),
    })

    photos.upsert(ACCOUNT_A, photo('provider-a', 'remote-a', '2024-01-01T00:00:00.000Z'))
    expect(photos.findByRemoteId(ACCOUNT_A, 'remote-a')).toMatchObject({
      remoteDeleted: false,
      remoteDeletedAt: null,
    })
  })

  test('atomically completes a main-library full scan and tombstones only unseen current-account media', () => {
    photos.upsert(ACCOUNT_A, photo('seen-a', 'seen-remote', '2024-01-01T00:00:00.000Z'))
    photos.upsert(ACCOUNT_A, photo('missing-a', 'missing-remote', '2024-01-01T00:00:00.000Z'))
    photos.upsert(ACCOUNT_B, photo('missing-b', 'other-account-remote', '2024-01-01T00:00:00.000Z'))
    catalog.startScan({ id: 'full-a', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })
    photos.upsertAndMarkSeen(
      ACCOUNT_A,
      photo('provider-seen', 'seen-remote', '2024-01-01T00:00:00.000Z'),
      'full-a',
    )

    const result = catalog.completeFullScan(ACCOUNT_A, 'full-a', '2026-08-11T00:00:00.000Z')

    expect(result).toEqual({ remoteDeleted: 1 })
    expect(catalog.getState(ACCOUNT_A, { type: 'library' })?.status).toBe('completed')
    expect(photos.findByRemoteId(ACCOUNT_A, 'seen-remote')).toMatchObject({
      remoteDeleted: false,
      remoteDeletedAt: null,
    })
    expect(photos.findByRemoteId(ACCOUNT_A, 'missing-remote')).toMatchObject({
      remoteDeleted: true,
      remoteDeletedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(photos.findByRemoteId(ACCOUNT_B, 'other-account-remote')).toMatchObject({
      remoteDeleted: false,
      remoteDeletedAt: null,
    })
    expect(() => catalog.completeFullScan(
      ACCOUNT_A,
      'full-a',
      '2026-08-12T00:00:00.000Z',
    )).toThrow('catalog full scan is not running')
  })

  test('supersedes an older running library full scan before a newer scan can start', () => {
    photos.upsert(ACCOUNT_A, photo('photo-a', 'remote-a', '2024-01-01T00:00:00.000Z'))
    catalog.startScan({ id: 'full-old', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })
    photos.upsertAndMarkSeen(
      ACCOUNT_A,
      photo('provider-a', 'remote-a', '2024-01-01T00:00:00.000Z'),
      'full-old',
    )

    catalog.startScan({ id: 'full-new', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })

    const oldScan = db.prepare(`
      SELECT status, error_code FROM catalog_scans WHERE id = 'full-old'
    `).get()
    expect(oldScan).toEqual({ status: 'failed', error_code: 'catalog_superseded' })
    expect(() => catalog.completeFullScan(
      ACCOUNT_A,
      'full-old',
      '2026-08-11T00:00:00.000Z',
    )).toThrow('catalog full scan is not running')
    expect(catalog.completeFullScan(
      ACCOUNT_A,
      'full-new',
      '2026-08-11T00:00:00.000Z',
    )).toEqual({ remoteDeleted: 1 })
  })

  test('does not mutate membership from a superseded scan worker', () => {
    catalog.startScan({ id: 'full-old', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })
    catalog.startScan({ id: 'full-new', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })

    catalog.upsertMembership(ACCOUNT_A, 'remote-old', 'album-a', 'full-old')
    catalog.upsertMembership(ACCOUNT_A, 'remote-new', 'album-a', 'full-new')
    catalog.upsertMembership(ACCOUNT_A, 'remote-unscoped', 'album-a')

    expect(catalog.listMembershipPhotoIds(ACCOUNT_A, 'album-a')).toEqual(new Set([
      'remote-new',
      'remote-unscoped',
    ]))
  })

  test('atomically rejects membership when another connection supersedes the scan before insertion', () => {
    catalog.startScan({ id: 'full-a', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })
    const otherConnection = new Database(join(tmpDir, 'test.db'))
    const interleavedDb = {
      prepare(sql: string) {
        if (sql.includes('INSERT INTO photo_album_memberships')) {
          otherConnection.prepare(`
            UPDATE catalog_scans
            SET status = 'failed', error_code = 'catalog_superseded'
            WHERE id = 'full-a'
          `).run()
        }
        return db.prepare(sql)
      },
    } as unknown as Database.Database
    const interleavedCatalog = new CatalogRepository(interleavedDb)

    try {
      interleavedCatalog.upsertMembership(ACCOUNT_A, 'remote-a', 'album-a', 'full-a')
    } finally {
      otherConnection.close()
    }

    expect(catalog.listMembershipPhotoIds(ACCOUNT_A, 'album-a')).toEqual(new Set())
  })

  test('uses memberships instead of a conflicting legacy album ID', () => {
    photos.upsert(ACCOUNT_A, {
      ...photo('photo-a', 'remote-a', '2024-01-01T00:00:00.000Z'),
      albumId: 'legacy-album-a',
    })
    catalog.upsertMembership(ACCOUNT_A, 'remote-a', 'authoritative-album-b')

    expect(photos.list(ACCOUNT_A, { page: 1, pageSize: 50, albumId: 'legacy-album-a' }).items).toEqual([])
    expect(photos.list(ACCOUNT_A, { page: 1, pageSize: 50, albumId: 'authoritative-album-b' }).items.map(photo => photo.remoteId)).toEqual(['remote-a'])
  })

  test('continues after the keyset cursor when a newer row is inserted', () => {
    photos.upsert(ACCOUNT_A, photo('oldest', 'remote-1', '2024-01-01T00:00:00.000Z'))
    photos.upsert(ACCOUNT_A, photo('middle', 'remote-2', '2024-01-02T00:00:00.000Z'))
    photos.upsert(ACCOUNT_A, photo('newest', 'remote-3', '2024-01-03T00:00:00.000Z'))

    const first = photos.listKeyset(ACCOUNT_A, { page: 1, pageSize: 2 })
    photos.upsert(ACCOUNT_A, photo('inserted', 'remote-4', '2024-01-04T00:00:00.000Z'))
    const second = photos.listKeyset(ACCOUNT_A, { page: 1, pageSize: 2 }, first.cursor)

    expect(first.items.map(item => item.remoteId)).toEqual(['remote-3', 'remote-2'])
    expect(second.items.map(item => item.remoteId)).toEqual(['remote-1'])
  })

  test('updates downloaded and local status by remote identity without crossing accounts', () => {
    photos.upsert(ACCOUNT_A, photo('photo-a', 'shared-remote', '2024-01-01T00:00:00.000Z'))
    photos.upsert(ACCOUNT_B, photo('photo-b', 'shared-remote', '2024-01-01T00:00:00.000Z'))

    photos.markDownloadedByRemoteId(ACCOUNT_A, 'shared-remote', '/backup/a.jpg')
    photos.markDownloadedByRemoteId(ACCOUNT_B, 'shared-remote', '/backup/b.jpg')
    photos.setLocalFileStatusByRemoteId(ACCOUNT_A, 'shared-remote', 'missing', '2026-08-11T00:00:00.000Z')

    expect(photos.findByRemoteId(ACCOUNT_A, 'shared-remote')).toMatchObject({
      downloaded: true,
      localPath: '/backup/a.jpg',
      localFileStatus: 'missing',
      localCheckedAt: '2026-08-11T00:00:00.000Z',
    })
    expect(photos.findByRemoteId(ACCOUNT_B, 'shared-remote')).toMatchObject({
      downloaded: true,
      localPath: '/backup/b.jpg',
      localFileStatus: 'available',
    })
  })

  function lastSeen(photoId: string): string | null {
    const row = db.prepare('SELECT last_seen_full_scan_id FROM photo_index WHERE id = ?').get(photoId) as {
      last_seen_full_scan_id: string | null
    }
    return row.last_seen_full_scan_id
  }
})

function photo(id: string, remoteId: string, takenAt: string) {
  return { id, remoteId, filename: `${id}.jpg`, fileType: 'photo' as const, mimeType: 'image/jpeg', takenAt }
}
