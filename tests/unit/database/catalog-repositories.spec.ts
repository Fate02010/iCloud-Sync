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

  test('does not persist a membership scan ID from another account', () => {
    catalog.startScan({ id: 'scan-a', accountId: ACCOUNT_A, scope: { type: 'library' }, kind: 'full' })
    catalog.startScan({ id: 'scan-b', accountId: ACCOUNT_B, scope: { type: 'library' }, kind: 'full' })

    catalog.upsertMembership(ACCOUNT_A, 'photo-1', 'album-1', 'scan-b')
    catalog.upsertMembership(ACCOUNT_A, 'photo-2', 'album-1', 'scan-a')

    const rows = db.prepare(
      'SELECT photo_remote_id, last_seen_scan_id FROM photo_album_memberships WHERE account_id = ? ORDER BY photo_remote_id',
    ).all(ACCOUNT_A)
    expect(rows).toEqual([
      { photo_remote_id: 'photo-1', last_seen_scan_id: null },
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
