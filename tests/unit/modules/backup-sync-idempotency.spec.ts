import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { runMigrations } from '@electron/database/migrations/run-migrations'
import { AccountRepository } from '@electron/database/repositories/account-repo'
import { CatalogRepository } from '@electron/database/repositories/catalog-repo'
import { PhotoIndexRepository } from '@electron/database/repositories/photo-index-repo'
import { SyncItemRepository } from '@electron/database/repositories/sync-item-repo'
import { SyncProfileRepository } from '@electron/database/repositories/sync-profile-repo'
import { SyncRunRepository } from '@electron/database/repositories/sync-run-repo'
import { BackupSummaryService } from '@electron/modules/sync/backup-summary-service'
import { SyncScanner } from '@electron/modules/sync/sync-scanner'

const ACCOUNT_ID = 'account-a'

describe('backup synchronization idempotency', () => {
  let directory: string
  let targetDir: string
  let db: Database.Database

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'icloud-backup-idempotency-'))
    targetDir = join(directory, 'backup')
    mkdirSync(targetDir)
    db = new Database(join(directory, 'test.db'))
    db.pragma('foreign_keys = ON')
    runMigrations(db)
    new AccountRepository(db).insert({ id: ACCOUNT_ID, appleId: 'a@icloud.com', displayName: 'A', status: 1 })
  })

  afterEach(() => {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })

  test('a second preparation has no candidate and remote deletion retains the valid local backup', async () => {
    const photo = {
      id: 'photo-1', remoteId: 'remote-1', filename: 'photo.jpg', fileType: 'photo' as const,
      mimeType: 'image/jpeg', fileSize: 100, width: 10, height: 10,
      takenAt: '2026-08-01T00:00:00.000Z', downloaded: false,
    }
    const photos = new PhotoIndexRepository(db)
    const items = new SyncItemRepository(db)
    const profiles = new SyncProfileRepository(db)
    const runs = new SyncRunRepository(db)
    photos.upsert(ACCOUNT_ID, photo)
    profiles.upsert(ACCOUNT_ID, { targetDir, targetVolumeIdentity: 'volume-a' })
    const scanner = new SyncScanner({
      profileRepo: profiles,
      runRepo: runs,
      itemRepo: items,
      provider: { getCursorPage: vi.fn(async () => ({ items: [photo] })) },
      systemService: {
        assertWritable: vi.fn(),
        getVolumeIdentity: vi.fn(async () => 'volume-a'),
        getDiskSpace: vi.fn(async () => ({ total: 100 * 1024 ** 3, used: 0, free: 100 * 1024 ** 3 })),
      },
      appleIdForAccount: () => 'a@icloud.com',
      fileSize: vi.fn(async path => {
        try { return statSync(path).size } catch { return undefined }
      }),
    })

    const first = await scanner.prepare(ACCOUNT_ID, 'initial')
    expect(first.candidateFiles).toBe(1)
    const relativePath = items.get(ACCOUNT_ID, photo.remoteId)!.relativePath
    const localPath = join(targetDir, relativePath)
    mkdirSync(dirname(localPath), { recursive: true })
    const original = Buffer.alloc(photo.fileSize, 7)
    writeFileSync(localPath, original)
    items.completeTransfer(ACCOUNT_ID, photo.remoteId, localPath, '2026-08-11T00:00:00.000Z')
    runs.updateStatus(ACCOUNT_ID, first.runId, 'completed', { finishedAt: '2026-08-11T00:00:00.000Z' })

    const second = await scanner.prepare(ACCOUNT_ID, 'incremental')
    expect(second.candidateFiles).toBe(0)

    const catalogs = new CatalogRepository(db)
    const deletionScan = catalogs.startScan({ accountId: ACCOUNT_ID, scope: { type: 'library' }, kind: 'full' })
    catalogs.completeFullScan(ACCOUNT_ID, deletionScan, '2026-08-11T01:00:00.000Z')

    expect(readFileSync(localPath)).toEqual(original)
    expect(new BackupSummaryService(items).summary(ACCOUNT_ID)).toMatchObject({
      icloudCurrentItems: 0,
      retainedRemoteDeletedItems: 1,
      pendingItems: 0,
      failedItems: 0,
    })
  })
})
