import { describe, expect, test, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runMigrations } from '@electron/database/migrations/run-migrations'
import { AccountRepository } from '@electron/database/repositories/account-repo'
import { SyncProfileRepository } from '@electron/database/repositories/sync-profile-repo'
import { SyncRunRepository } from '@electron/database/repositories/sync-run-repo'
import { SyncItemRepository } from '@electron/database/repositories/sync-item-repo'
import { DownloadHistoryRepository } from '@electron/database/repositories/download-history-repo'
import { PhotoIndexRepository } from '@electron/database/repositories/photo-index-repo'

const ACCOUNT_A = 'account-a'
const ACCOUNT_B = 'account-b'

describe('sync repositories', () => {
  let directory: string
  let db: Database.Database
  let profiles: SyncProfileRepository
  let runs: SyncRunRepository
  let items: SyncItemRepository
  let history: DownloadHistoryRepository
  let photos: PhotoIndexRepository

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'icloud-sync-repositories-'))
    db = new Database(join(directory, 'test.db'))
    db.pragma('foreign_keys = ON')
    runMigrations(db)
    const accounts = new AccountRepository(db)
    accounts.insert({ id: ACCOUNT_A, appleId: 'a@icloud.com', displayName: 'A', status: 1 })
    accounts.insert({ id: ACCOUNT_B, appleId: 'b@icloud.com', displayName: 'B', status: 1 })
    profiles = new SyncProfileRepository(db)
    runs = new SyncRunRepository(db)
    items = new SyncItemRepository(db)
    history = new DownloadHistoryRepository(db)
    photos = new PhotoIndexRepository(db)
  })

  afterEach(() => {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })

  test('stores profiles and runs within the account boundary', () => {
    profiles.upsert(ACCOUNT_A, {
      targetDir: '/Volumes/backup-a',
      targetVolumeIdentity: 'dev:1',
      syncFrequency: 'daily',
    })
    expect(profiles.get(ACCOUNT_A)).toMatchObject({
      accountId: ACCOUNT_A,
      targetDir: '/Volumes/backup-a',
      syncFrequency: 'daily',
      initialSyncCompleted: false,
    })
    expect(profiles.get(ACCOUNT_B)).toBeUndefined()

    runs.create({
      id: 'run-a',
      accountId: ACCOUNT_A,
      mode: 'initial',
      status: 'scanning',
      targetDir: '/Volumes/backup-a',
      targetVolumeIdentity: 'dev:1',
    })
    expect(runs.get(ACCOUNT_A, 'run-a')?.accountId).toBe(ACCOUNT_A)
    expect(runs.get(ACCOUNT_B, 'run-a')).toBeUndefined()
  })

  test('updates run status and counters using the current sync schema', () => {
    runs.create({ id: 'run-a', accountId: ACCOUNT_A, mode: 'initial', status: 'scanning', targetDir: '/a', targetVolumeIdentity: 'a' })

    runs.updateCounters(ACCOUNT_A, 'run-a', { scannedFiles: 4, candidateFiles: 2, estimatedBytes: 128 })
    runs.updateStatus(ACCOUNT_A, 'run-a', 'completed', { finishedAt: '2026-08-04T00:00:00.000Z' })

    expect(runs.get(ACCOUNT_A, 'run-a')).toMatchObject({
      status: 'completed',
      scannedFiles: 4,
      candidateFiles: 2,
      estimatedBytes: 128,
      finishedAt: '2026-08-04T00:00:00.000Z',
    })
  })

  test('reuses one account-scoped nonterminal run and creates after it finishes', () => {
    const first = runs.createIfNoActive({
      id: 'run-a', accountId: ACCOUNT_A, mode: 'initial', targetDir: '/a', targetVolumeIdentity: 'a',
    })
    const duplicate = runs.createIfNoActive({
      id: 'run-a-duplicate', accountId: ACCOUNT_A, mode: 'incremental', targetDir: '/a', targetVolumeIdentity: 'a',
    })
    const otherAccount = runs.createIfNoActive({
      id: 'run-b', accountId: ACCOUNT_B, mode: 'initial', targetDir: '/b', targetVolumeIdentity: 'b',
    })

    expect(first).toMatchObject({ created: true, run: { id: 'run-a' } })
    expect(duplicate).toMatchObject({ created: false, run: { id: 'run-a' } })
    expect(otherAccount).toMatchObject({ created: true, run: { id: 'run-b' } })
    expect(runs.findNonTerminal(ACCOUNT_A)?.id).toBe('run-a')

    runs.updateStatus(ACCOUNT_A, 'run-a', 'completed')
    expect(runs.createIfNoActive({
      id: 'run-a-next', accountId: ACCOUNT_A, mode: 'incremental', targetDir: '/a', targetVolumeIdentity: 'a',
    })).toMatchObject({ created: true, run: { id: 'run-a-next' } })
  })

  test('reuses an active run observed through another WAL connection', () => {
    db.pragma('journal_mode = WAL')
    const otherDb = new Database(join(directory, 'test.db'))
    otherDb.pragma('journal_mode = WAL')
    otherDb.pragma('foreign_keys = ON')
    try {
      runs.createIfNoActive({
        id: 'run-a', accountId: ACCOUNT_A, mode: 'initial', targetDir: '/a', targetVolumeIdentity: 'a',
      })
      const result = new SyncRunRepository(otherDb).createIfNoActive({
        id: 'run-other-connection', accountId: ACCOUNT_A, mode: 'incremental', targetDir: '/a', targetVolumeIdentity: 'a',
      })

      expect(result).toMatchObject({ created: false, run: { id: 'run-a' } })
      expect(db.prepare("SELECT COUNT(*) AS count FROM sync_runs WHERE account_id = ? AND status IN ('scanning', 'awaiting_confirmation', 'syncing', 'paused')").get(ACCOUNT_A)).toEqual({ count: 1 })
    } finally {
      otherDb.close()
    }
  })

  test('does not mutate a failed run when another run owns the account', () => {
    runs.create({
      id: 'run-failed', accountId: ACCOUNT_A, mode: 'initial', status: 'partial_failed',
      targetDir: '/a', targetVolumeIdentity: 'a', failedFiles: 1,
    })
    items.upsertScanned(ACCOUNT_A, {
      remoteId: 'failed-media', filename: 'failed.jpg', fileType: 'photo', relativePath: 'failed.jpg',
      state: 'failed', candidateRunId: 'run-failed',
    })
    runs.create({
      id: 'run-active', accountId: ACCOUNT_A, mode: 'incremental', status: 'awaiting_confirmation',
      targetDir: '/a', targetVolumeIdentity: 'a',
    })

    expect(runs.claimFailedRetry(ACCOUNT_A, 'run-failed')).toEqual({ status: 'active' })
    expect(runs.get(ACCOUNT_A, 'run-failed')).toMatchObject({ status: 'partial_failed', failedFiles: 1 })
    expect(items.get(ACCOUNT_A, 'failed-media')).toMatchObject({ state: 'failed' })
  })

  test('atomically completes a sync item and its photo download state', () => {
    runs.create({
      id: 'run-a', accountId: ACCOUNT_A, mode: 'initial', status: 'syncing',
      targetDir: '/a', targetVolumeIdentity: 'a',
    })
    items.upsertScanned(ACCOUNT_A, {
      remoteId: 'remote-1', filename: 'a.jpg', fileType: 'photo', relativePath: 'a.jpg',
      state: 'pending', candidateRunId: 'run-a',
    })

    expect(() => items.completeTransfer(
      ACCOUNT_A, 'remote-1', '/a/a.jpg', '2026-08-11T00:00:00.000Z',
    )).toThrow('sync transfer photo is missing')
    expect(items.get(ACCOUNT_A, 'remote-1')?.state).toBe('pending')

    photos.upsert(ACCOUNT_A, {
      id: 'photo-1', remoteId: 'remote-1', filename: 'a.jpg', fileType: 'photo', mimeType: 'image/jpeg',
    })
    items.completeTransfer(ACCOUNT_A, 'remote-1', '/a/a.jpg', '2026-08-11T00:00:00.000Z')

    expect(items.get(ACCOUNT_A, 'remote-1')).toMatchObject({ state: 'completed', completedAt: '2026-08-11T00:00:00.000Z' })
    expect(photos.findByRemoteId(ACCOUNT_A, 'remote-1')).toMatchObject({
      downloaded: true, localPath: '/a/a.jpg', localFileStatus: 'available',
    })
  })

  test('sync item lookup cannot return another account item with the same remote id', () => {
    runs.create({ id: 'run-a', accountId: ACCOUNT_A, mode: 'initial', status: 'scanning', targetDir: '/a', targetVolumeIdentity: 'a' })
    runs.create({ id: 'run-b', accountId: ACCOUNT_B, mode: 'initial', status: 'scanning', targetDir: '/b', targetVolumeIdentity: 'b' })
    items.upsertScanned(ACCOUNT_A, {
      remoteId: 'remote-1',
      filename: 'a.jpg',
      fileType: 'photo',
      fileSize: 10,
      relativePath: '2026/08/a.jpg',
      state: 'pending',
      candidateRunId: 'run-a',
    })
    items.upsertScanned(ACCOUNT_B, {
      remoteId: 'remote-1',
      filename: 'b.jpg',
      fileType: 'photo',
      fileSize: 20,
      relativePath: '2026/08/b.jpg',
      state: 'pending',
      candidateRunId: 'run-b',
    })

    expect(items.get(ACCOUNT_A, 'remote-1')?.accountId).toBe(ACCOUNT_A)
    expect(items.get(ACCOUNT_B, 'remote-1')?.accountId).toBe(ACCOUNT_B)
    expect(items.listForRun(ACCOUNT_B, 'run-a')).toEqual([])
  })

  test('lists only pending items for the requested account and run', () => {
    runs.create({ id: 'run-a', accountId: ACCOUNT_A, mode: 'initial', status: 'scanning', targetDir: '/a', targetVolumeIdentity: 'a' })
    runs.create({ id: 'run-b', accountId: ACCOUNT_B, mode: 'initial', status: 'scanning', targetDir: '/b', targetVolumeIdentity: 'b' })
    items.upsertScanned(ACCOUNT_A, { remoteId: 'a-pending', filename: 'a.jpg', fileType: 'photo', relativePath: 'a.jpg', state: 'pending', candidateRunId: 'run-a' })
    items.upsertScanned(ACCOUNT_A, { remoteId: 'a-complete', filename: 'b.jpg', fileType: 'photo', relativePath: 'b.jpg', state: 'completed', candidateRunId: 'run-a' })
    items.upsertScanned(ACCOUNT_B, { remoteId: 'b-pending', filename: 'c.jpg', fileType: 'photo', relativePath: 'c.jpg', state: 'pending', candidateRunId: 'run-b' })

    expect(items.listPendingByRemoteIds(ACCOUNT_A, 'run-a', ['a-pending', 'a-complete', 'b-pending']).map(item => item.remoteId)).toEqual(['a-pending'])
    expect(items.listForRun(ACCOUNT_A, 'run-a').map(item => item.remoteId)).toEqual(['a-pending', 'a-complete'])
  })

  test('marks completion and failure without crossing accounts', () => {
    items.upsertScanned(ACCOUNT_A, { remoteId: 'remote-1', filename: 'a.jpg', fileType: 'photo', relativePath: 'a.jpg', state: 'pending' })
    items.markCompleted(ACCOUNT_B, 'remote-1', '2026-08-04T00:00:00.000Z')
    expect(items.get(ACCOUNT_A, 'remote-1')?.state).toBe('pending')
    items.markFailed(ACCOUNT_A, 'remote-1', 'engine_network_unavailable', 3)
    expect(items.get(ACCOUNT_A, 'remote-1')).toMatchObject({ state: 'failed', lastErrorCode: 'engine_network_unavailable', retryCount: 3 })
  })

  test('preserves the first stable relative path when a media identity is scanned again', () => {
    items.upsertScanned(ACCOUNT_A, {
      remoteId: 'remote-1',
      filename: 'original.jpg',
      fileType: 'photo',
      relativePath: '2026/08/original.jpg',
      state: 'completed',
    })

    items.upsertScanned(ACCOUNT_A, {
      remoteId: 'remote-1',
      filename: 'renamed.jpg',
      fileType: 'photo',
      relativePath: '2026/08/renamed.jpg',
      state: 'pending',
    })

    expect(items.get(ACCOUNT_A, 'remote-1')).toMatchObject({
      filename: 'renamed.jpg',
      relativePath: '2026/08/original.jpg',
      state: 'pending',
    })
  })

  test('adding the same media identity to one download task is an idempotent no-op', () => {
    photos.upsert(ACCOUNT_A, {
      id: 'photo-1',
      remoteId: 'remote-1',
      filename: 'a.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
    })
    photos.upsert(ACCOUNT_B, {
      id: 'photo-b',
      remoteId: 'remote-b',
      filename: 'b.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
    })
    history.createTask(ACCOUNT_A, { id: 'task-1', targetDir: '/backup', totalFiles: 1 })

    history.addItem(ACCOUNT_A, 'task-1', { id: 'item-1', photoIndexId: 'photo-1' })
    expect(() => history.addItem(
      ACCOUNT_A,
      'task-1',
      { id: 'item-2', photoIndexId: 'photo-1' },
    )).not.toThrow()

    expect(history.listItems(ACCOUNT_A, 'task-1').map(item => item.id)).toEqual(['item-1'])
    expect(() => history.addItem(
      ACCOUNT_B,
      'task-1',
      { id: 'cross-account', photoIndexId: 'photo-1' },
    )).toThrow('does not belong to account')
    expect(() => history.addItem(
      ACCOUNT_A,
      'task-1',
      { id: 'cross-account-photo', photoIndexId: 'photo-b' },
    )).toThrow('does not belong to account')
  })
})
