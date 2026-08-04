import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runMigrations } from '@electron/database/migrations/run-migrations'
import { AccountRepository } from '@electron/database/repositories/account-repo'
import { PhotoIndexRepository } from '@electron/database/repositories/photo-index-repo'
import { AlbumRepository } from '@electron/database/repositories/album-repo'
import { SettingsRepository } from '@electron/database/repositories/settings-repo'
import { DownloadHistoryRepository } from '@electron/database/repositories/download-history-repo'

const ACCOUNT_A = 'acc-a'
const ACCOUNT_B = 'acc-b'

describe('account isolation', () => {
  let tmpDir: string
  let db: Database.Database
  let photos: PhotoIndexRepository
  let albums: AlbumRepository
  let settings: SettingsRepository
  let history: DownloadHistoryRepository

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-sync-iso-'))
    db = new Database(join(tmpDir, 'test.db'))
    db.pragma('foreign_keys = ON')
    runMigrations(db)

    const accountRepo = new AccountRepository(db)
    accountRepo.insert({ id: ACCOUNT_A, appleId: 'a@icloud.com', displayName: 'Account A', status: 1 })
    accountRepo.insert({ id: ACCOUNT_B, appleId: 'b@icloud.com', displayName: 'Account B', status: 1 })

    photos = new PhotoIndexRepository(db)
    albums = new AlbumRepository(db)
    settings = new SettingsRepository(db)
    history = new DownloadHistoryRepository(db)
  })

  afterEach(() => {
    db.close()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  test('photo list never returns another account data', () => {
    photos.upsert(ACCOUNT_A, {
      id: 'pa',
      remoteId: 'remote-A',
      filename: 'a.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
    })
    photos.upsert(ACCOUNT_B, {
      id: 'pb',
      remoteId: 'remote-B',
      filename: 'b.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
    })

    const resultA = photos.list(ACCOUNT_A, { page: 1, pageSize: 50 })
    const resultB = photos.list(ACCOUNT_B, { page: 1, pageSize: 50 })

    expect(resultA.items).toHaveLength(1)
    expect(resultA.items[0].remoteId).toBe('remote-A')
    expect(resultB.items).toHaveLength(1)
    expect(resultB.items[0].remoteId).toBe('remote-B')
  })

  test('photo list applies filters and hides remotely deleted rows by default', () => {
    photos.upsert(ACCOUNT_A, {
      id: 'photo-2024',
      remoteId: 'remote-photo-2024',
      filename: 'photo-2024.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
      takenAt: '2024-03-01T00:00:00.000Z',
      albumId: 'album-a',
    })
    photos.upsert(ACCOUNT_A, {
      id: 'video-2024',
      remoteId: 'remote-video-2024',
      filename: 'video-2024.mov',
      fileType: 'video',
      mimeType: 'video/quicktime',
      takenAt: '2024-03-02T00:00:00.000Z',
      albumId: 'album-a',
    })
    photos.upsert(ACCOUNT_A, {
      id: 'deleted-2024',
      remoteId: 'remote-deleted-2024',
      filename: 'deleted-2024.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
      takenAt: '2024-03-03T00:00:00.000Z',
      albumId: 'album-a',
      remoteDeleted: true,
    })

    const result = photos.list(ACCOUNT_A, {
      page: 1,
      pageSize: 50,
      type: 'photo',
      year: 2024,
      month: 3,
      albumId: 'album-a',
    })

    expect(result.items.map(photo => photo.id)).toEqual(['photo-2024'])
    expect(result.total).toBe(1)
  })

  test('cloud library summary stays within the active account and excludes remote deletions', () => {
    photos.upsert(ACCOUNT_A, {
      id: 'photo-downloaded', remoteId: 'remote-photo-downloaded', filename: 'photo.jpg', fileType: 'photo', mimeType: 'image/jpeg', fileSize: 100, downloaded: true,
    })
    photos.upsert(ACCOUNT_A, {
      id: 'video-indexed', remoteId: 'remote-video-indexed', filename: 'video.mov', fileType: 'video', mimeType: 'video/quicktime', fileSize: 200,
    })
    photos.upsert(ACCOUNT_A, {
      id: 'photo-deleted', remoteId: 'remote-photo-deleted', filename: 'deleted.jpg', fileType: 'photo', mimeType: 'image/jpeg', fileSize: 300, downloaded: true, remoteDeleted: true,
    })
    photos.upsert(ACCOUNT_B, {
      id: 'other-account', remoteId: 'remote-other-account', filename: 'other.jpg', fileType: 'photo', mimeType: 'image/jpeg', fileSize: 400, downloaded: true,
    })

    expect(photos.summary(ACCOUNT_A)).toEqual({
      indexedItems: 2,
      indexedPhotos: 1,
      indexedVideos: 1,
      downloadedItems: 1,
      downloadedBytes: 100,
    })
  })

  test('photo findByRemoteId is scoped to account', () => {
    photos.upsert(ACCOUNT_A, {
      id: 'pa',
      remoteId: 'shared-remote',
      filename: 'a.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
    })
    photos.upsert(ACCOUNT_B, {
      id: 'pb',
      remoteId: 'shared-remote',
      filename: 'b.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
    })

    // Same remote_id, different accounts — both must resolve independently
    expect(photos.findByRemoteId(ACCOUNT_A, 'shared-remote')?.id).toBe('pa')
    expect(photos.findByRemoteId(ACCOUNT_B, 'shared-remote')?.id).toBe('pb')
    // Cross-account lookup returns undefined
    expect(photos.findByRemoteId(ACCOUNT_A, 'missing')).toBeUndefined()
  })

  test('photo findById is scoped to account', () => {
    photos.upsert(ACCOUNT_A, {
      id: 'pa',
      remoteId: 'r-a',
      filename: 'a.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
    })

    // Cross-account access by id must return undefined
    expect(photos.findById(ACCOUNT_B, 'pa')).toBeUndefined()
    expect(photos.findById(ACCOUNT_A, 'pa')?.id).toBe('pa')
  })

  test('photo markDownloaded only affects the owning account', () => {
    photos.upsert(ACCOUNT_A, {
      id: 'pa',
      remoteId: 'r-a',
      filename: 'a.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
    })

    // Cross-account markDownloaded must not update anything
    photos.markDownloaded(ACCOUNT_B, 'pa', '/b/a.jpg')
    expect(photos.findById(ACCOUNT_A, 'pa')?.downloaded).toBe(false)

    // Same-account markDownloaded updates the row
    photos.markDownloaded(ACCOUNT_A, 'pa', '/a/a.jpg')
    const updated = photos.findById(ACCOUNT_A, 'pa')
    expect(updated?.downloaded).toBe(true)
    expect(updated?.localPath).toBe('/a/a.jpg')
  })

  test('album list is scoped to account', () => {
    albums.upsert(ACCOUNT_A, { id: 'aa', remoteId: 'album-a', name: 'Album A', photoCount: 0, source: 'user' })
    albums.upsert(ACCOUNT_B, { id: 'ab', remoteId: 'album-b', name: 'Album B', photoCount: 0, source: 'user' })

    const albumsA = albums.list(ACCOUNT_A)
    const albumsB = albums.list(ACCOUNT_B)

    expect(albumsA).toHaveLength(1)
    expect(albumsA[0].remoteId).toBe('album-a')
    expect(albumsB).toHaveLength(1)
    expect(albumsB[0].remoteId).toBe('album-b')
  })

  test('album findByRemoteId is scoped to account', () => {
    albums.upsert(ACCOUNT_A, { id: 'aa', remoteId: 'shared-album', name: 'A', photoCount: 0, source: 'user' })
    albums.upsert(ACCOUNT_B, { id: 'ab', remoteId: 'shared-album', name: 'B', photoCount: 0, source: 'user' })

    expect(albums.findByRemoteId(ACCOUNT_A, 'shared-album')?.id).toBe('aa')
    expect(albums.findByRemoteId(ACCOUNT_B, 'shared-album')?.id).toBe('ab')
  })

  test('settings get/upsert are scoped to account', () => {
    settings.upsert(ACCOUNT_A, { downloadDir: '/dir/a' })
    settings.upsert(ACCOUNT_B, { downloadDir: '/dir/b' })

    expect(settings.get(ACCOUNT_A)?.downloadDir).toBe('/dir/a')
    expect(settings.get(ACCOUNT_B)?.downloadDir).toBe('/dir/b')
  })

  test('settings update does not leak across accounts', () => {
    settings.upsert(ACCOUNT_A, { downloadDir: '/dir/a' })
    settings.upsert(ACCOUNT_B, { downloadDir: '/dir/b' })

    settings.upsert(ACCOUNT_A, { downloadDir: '/dir/a-updated' })

    expect(settings.get(ACCOUNT_A)?.downloadDir).toBe('/dir/a-updated')
    expect(settings.get(ACCOUNT_B)?.downloadDir).toBe('/dir/b')
  })

  test('download task list is scoped to account', () => {
    history.createTask(ACCOUNT_A, { id: 'ta', targetDir: '/a', totalFiles: 1 })
    history.createTask(ACCOUNT_B, { id: 'tb', targetDir: '/b', totalFiles: 1 })

    const tasksA = history.listTasks(ACCOUNT_A, { page: 1, pageSize: 50 })
    const tasksB = history.listTasks(ACCOUNT_B, { page: 1, pageSize: 50 })

    expect(tasksA.items).toHaveLength(1)
    expect(tasksA.items[0].id).toBe('ta')
    expect(tasksB.items).toHaveLength(1)
    expect(tasksB.items[0].id).toBe('tb')
  })

  test('getTask returns undefined for cross-account task id', () => {
    history.createTask(ACCOUNT_A, { id: 'ta', targetDir: '/a', totalFiles: 1 })

    expect(history.getTask(ACCOUNT_A, 'ta')?.id).toBe('ta')
    // Cross-account access must not resolve
    expect(history.getTask(ACCOUNT_B, 'ta')).toBeUndefined()
  })

  test('updateTaskStatus refuses cross-account task', () => {
    history.createTask(ACCOUNT_A, { id: 'ta', targetDir: '/a', totalFiles: 1 })

    history.updateTaskStatus(ACCOUNT_B, 'ta', 'completed')
    // Task status remains unchanged because the account boundary filtered it out
    expect(history.getTask(ACCOUNT_A, 'ta')?.status).toBe('pending')

    history.updateTaskStatus(ACCOUNT_A, 'ta', 'completed')
    expect(history.getTask(ACCOUNT_A, 'ta')?.status).toBe('completed')
  })

  test('download progress and unfinished task recovery remain scoped to the owning account', () => {
    history.createTask(ACCOUNT_A, { id: 'running-a', targetDir: '/a', status: 'running' })
    history.createTask(ACCOUNT_B, { id: 'paused-b', targetDir: '/b', status: 'paused' })
    history.createTask(ACCOUNT_B, { id: 'completed-b', targetDir: '/b', status: 'completed' })

    history.updateTaskProgress(ACCOUNT_B, 'running-a', {
      completedFiles: 99,
      failedFiles: 0,
      downloadedBytes: 999,
    })
    expect(history.getTask(ACCOUNT_A, 'running-a')?.completedFiles).toBe(0)

    history.updateTaskProgress(ACCOUNT_A, 'running-a', {
      completedFiles: 1,
      failedFiles: 0,
      downloadedBytes: 100,
    })
    expect(history.getTask(ACCOUNT_A, 'running-a')).toMatchObject({
      completedFiles: 1,
      downloadedBytes: 100,
    })
    expect(history.listUnfinishedTasks(ACCOUNT_A).map(task => task.id)).toEqual(['running-a'])
    expect(history.listUnfinishedTasks(ACCOUNT_B).map(task => task.id)).toEqual(['paused-b'])
  })

  test('download items are scoped to account through task', () => {
    history.createTask(ACCOUNT_A, { id: 'ta', targetDir: '/a', totalFiles: 1 })
    history.createTask(ACCOUNT_B, { id: 'tb', targetDir: '/b', totalFiles: 1 })

    photos.upsert(ACCOUNT_A, {
      id: 'pa',
      remoteId: 'r-a',
      filename: 'a.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
    })
    photos.upsert(ACCOUNT_B, {
      id: 'pb',
      remoteId: 'r-b',
      filename: 'b.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
    })

    history.addItem(ACCOUNT_A, 'ta', { id: 'ia', photoIndexId: 'pa', status: 'pending' })
    history.addItem(ACCOUNT_B, 'tb', { id: 'ib', photoIndexId: 'pb', status: 'pending' })

    const itemsA = history.listItems(ACCOUNT_A, 'ta')
    const itemsB = history.listItems(ACCOUNT_B, 'tb')

    expect(itemsA).toHaveLength(1)
    expect(itemsA[0].id).toBe('ia')
    expect(itemsB).toHaveLength(1)
    expect(itemsB[0].id).toBe('ib')

    // Cross-account item listing through foreign task id must be empty
    expect(history.listItems(ACCOUNT_A, 'tb')).toHaveLength(0)
    expect(history.listItems(ACCOUNT_B, 'ta')).toHaveLength(0)
  })
})
