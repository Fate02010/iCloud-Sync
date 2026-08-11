import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runMigrations } from '@electron/database/migrations/run-migrations'
import { PhotoIndexRepository } from '@electron/database/repositories/photo-index-repo'

describe('PhotoIndexRepository local media', () => {
  let tmpDir: string
  let db: Database.Database
  let repo: PhotoIndexRepository

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-sync-local-media-'))
    db = new Database(join(tmpDir, 'test.db'))
    db.pragma('foreign_keys = ON')
    runMigrations(db)
    db.prepare('INSERT INTO accounts (id, apple_id) VALUES (?, ?)').run('account-a', 'a@example.com')
    db.prepare('INSERT INTO accounts (id, apple_id) VALUES (?, ?)').run('account-b', 'b@example.com')
    insertPhoto('local-a', 'account-a', 1, '/managed/a.jpg', 'available', '2025-01-15T00:00:00.000Z')
    insertPhoto('missing-a', 'account-a', 1, '/managed/missing.jpg', 'missing', '2025-12-31T23:59:59.000Z')
    insertPhoto('not-downloaded', 'account-a', 0, null, 'unknown')
    insertPhoto('local-b', 'account-b', 1, '/managed/b.jpg', 'available')
    repo = new PhotoIndexRepository(db)
  })

  afterEach(() => {
    db.close()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  function insertPhoto(
    id: string,
    accountId: string,
    downloaded: number,
    localPath: string | null,
    localStatus: string,
    takenAt = '2025-01-01T00:00:00.000Z',
  ): void {
    db.prepare(
      `INSERT INTO photo_index (
        id, account_id, remote_id, filename, file_type, mime_type,
        file_size, taken_at, local_path, downloaded, local_file_status
      ) VALUES (?, ?, ?, ?, 'photo', 'image/jpeg', 100, ?, ?, ?, ?)`,
    ).run(id, accountId, `remote-${id}`, `${id}.jpg`, takenAt, localPath, downloaded, localStatus)
  }

  test('本地媒体查询只返回当前账号已下载且有路径的记录', () => {
    const result = repo.listLocalMedia('account-a', {
      page: 1,
      pageSize: 20,
      status: 'all',
      type: 'all',
    })

    expect(result.items.map(item => item.id)).toEqual(expect.arrayContaining(['local-a', 'missing-a']))
    expect(result.items).toHaveLength(2)
    expect(result.items.every(item => item.accountId === 'account-a')).toBe(true)
  })

  test('本地状态筛选和摘要只统计当前账号', () => {
    const result = repo.listLocalMedia('account-a', {
      page: 1,
      pageSize: 20,
      status: 'missing',
      type: 'photo',
    })

    expect(result.items.map(item => item.id)).toEqual(['missing-a'])
    expect(repo.getLocalMediaSummary('account-a')).toMatchObject({
      availableItems: 1,
      missingItems: 1,
      availableBytes: 100,
    })
  })

  test('本地媒体日期范围采用开始包含、结束排除的边界', () => {
    insertPhoto('before-range', 'account-a', 1, '/managed/before.jpg', 'available', '2024-12-31T23:59:59.000Z')
    insertPhoto('at-end', 'account-a', 1, '/managed/end.jpg', 'available', '2026-01-01T00:00:00.000Z')

    const result = repo.listLocalMedia('account-a', {
      page: 1,
      pageSize: 20,
      status: 'all',
      type: 'all',
      dateFrom: '2025-01-01',
      dateTo: '2026-01-01',
    })

    expect(result.items.map(item => item.id)).toEqual(expect.arrayContaining(['local-a', 'missing-a']))
    expect(result.items.map(item => item.id)).not.toEqual(expect.arrayContaining(['before-range', 'at-end']))
  })

  test('清除本地记录保留云端索引但重置下载和本地状态', () => {
    repo.clearLocalRecord('account-a', 'local-a')

    expect(repo.findById('account-a', 'local-a')).toMatchObject({
      downloaded: false,
      localPath: null,
      localFileStatus: 'unknown',
      remoteDeleted: false,
    })
  })

  test('状态更新不能越过账号边界', () => {
    repo.setLocalFileStatus('account-a', 'local-b', 'missing', '2026-08-05T00:00:00.000Z')

    expect(repo.findById('account-b', 'local-b')).toMatchObject({
      localFileStatus: 'available',
    })
  })

  test('全量校验分页在相同时间记录之间保持稳定顺序', () => {
    insertPhoto('tie-c', 'account-a', 1, '/managed/c.jpg', 'available', '2030-01-01T00:00:00.000Z')
    insertPhoto('tie-a', 'account-a', 1, '/managed/a2.jpg', 'available', '2030-01-01T00:00:00.000Z')
    insertPhoto('tie-b', 'account-a', 1, '/managed/b2.jpg', 'available', '2030-01-01T00:00:00.000Z')

    const ids = [1, 2, 3].flatMap(page =>
      repo.listDownloadedForVerification('account-a', { page, pageSize: 1 }).items.map(item => item.id),
    )

    expect(ids).toEqual(['tie-a', 'tie-b', 'tie-c'])
  })
})
