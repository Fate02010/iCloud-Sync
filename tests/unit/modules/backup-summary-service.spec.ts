import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runMigrations } from '@electron/database/migrations/run-migrations'
import { AccountRepository } from '@electron/database/repositories/account-repo'
import { PhotoIndexRepository } from '@electron/database/repositories/photo-index-repo'
import { SyncItemRepository } from '@electron/database/repositories/sync-item-repo'
import { BackupSummaryService } from '@electron/modules/sync/backup-summary-service'

describe('BackupSummaryService', () => {
  let directory: string
  let db: Database.Database

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'icloud-backup-summary-'))
    db = new Database(join(directory, 'test.db'))
    db.pragma('foreign_keys = ON')
    runMigrations(db)
    new AccountRepository(db).insert({ id: 'account-a', appleId: 'a@icloud.com', displayName: 'A', status: 1 })
  })

  afterEach(() => {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })

  test('separates current iCloud media from valid retained backups and sync states', () => {
    const photos = new PhotoIndexRepository(db)
    const items = new SyncItemRepository(db)
    const add = (remoteId: string, options: { remoteDeleted?: boolean; downloaded?: boolean; status?: 'available' | 'missing' }) => {
      photos.upsert('account-a', {
        id: remoteId, remoteId, filename: `${remoteId}.jpg`, fileType: 'photo', mimeType: 'image/jpeg',
        fileSize: 10, remoteDeleted: options.remoteDeleted, downloaded: options.downloaded,
        localPath: options.downloaded ? `/backup/${remoteId}.jpg` : null,
      })
      if (options.downloaded) {
        photos.markDownloadedByRemoteId('account-a', remoteId, `/backup/${remoteId}.jpg`)
      }
      if (options.downloaded && options.status === 'missing') {
        photos.setLocalFileStatusByRemoteId('account-a', remoteId, 'missing', '2026-08-11T00:00:00.000Z')
      }
    }
    add('r-current-ok', { downloaded: true, status: 'available' })
    add('r-current-pending', {})
    add('r-current-failed', {})
    add('r-deleted-kept', { remoteDeleted: true, downloaded: true, status: 'available' })
    add('r-deleted-missing', { remoteDeleted: true, downloaded: true, status: 'missing' })
    items.upsertScanned('account-a', { remoteId: 'r-current-pending', filename: 'p.jpg', fileType: 'photo', relativePath: 'p.jpg', state: 'pending' })
    items.upsertScanned('account-a', { remoteId: 'r-current-failed', filename: 'f.jpg', fileType: 'photo', relativePath: 'f.jpg', state: 'failed' })

    const summary = new BackupSummaryService(items).summary('account-a')

    expect(summary).toEqual({
      icloudCurrentItems: 3,
      backedUpCurrentItems: 1,
      retainedRemoteDeletedItems: 1,
      pendingItems: 1,
      failedItems: 1,
      lastCheckedAt: expect.any(String),
    })
  })
})
