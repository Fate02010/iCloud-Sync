import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runMigrations } from '@electron/database/migrations/run-migrations'
import { AccountRepository } from '@electron/database/repositories/account-repo'
import { SettingsRepository } from '@electron/database/repositories/settings-repo'
import { DownloadHistoryRepository } from '@electron/database/repositories/download-history-repo'
import { PhotoIndexRepository } from '@electron/database/repositories/photo-index-repo'
import { FakeProvider } from '@electron/platform/fake-provider'
import type { ICloudProvider } from '@electron/platform/icloud-provider'
import { AccountManager } from '@electron/modules/account/account-manager'
import { AuthModule } from '@electron/modules/auth/auth-module'
import type { Logger, Keychain } from '@electron/modules/auth/auth-types'

describe('AccountManager', () => {
  let tmpDir: string
  let db: Database.Database
  let accountRepo: AccountRepository
  let settingsRepo: SettingsRepository
  let downloadHistoryRepo: DownloadHistoryRepository
  let photoRepo: PhotoIndexRepository
  let keychainStore: Map<string, string>
  let keychain: Keychain
  let logger: Logger

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-sync-acc-'))
    db = new Database(join(tmpDir, 'test.db'))
    db.pragma('foreign_keys = ON')
    runMigrations(db)

    accountRepo = new AccountRepository(db)
    settingsRepo = new SettingsRepository(db)
    downloadHistoryRepo = new DownloadHistoryRepository(db)
    photoRepo = new PhotoIndexRepository(db)

    keychainStore = new Map()
    keychain = {
      saveToken: (appleId: string, token: string) => {
        keychainStore.set(appleId, token)
      },
      loadToken: (appleId: string) => keychainStore.get(appleId) ?? null,
      deleteToken: (appleId: string) => {
        keychainStore.delete(appleId)
      },
    }

    // 静默 logger，仅记录必要信息，测试不依赖日志输出
    logger = {
      info: () => {},
      warn: () => {},
      error: () => {},
      debug: () => {},
    }
  })

  afterEach(() => {
    db.close()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  function createManager(provider: ICloudProvider = new FakeProvider({ authMode: 'immediate' })) {
    return new AccountManager({
      accountRepo,
      settingsRepo,
      downloadHistoryRepo,
      keychain,
      logger,
      auth: new AuthModule({ provider, keychain, logger }),
    })
  }

  test('successful authentication creates account and default settings', async () => {
    const manager = createManager()
    const result = await manager.addAccount('user@icloud.com', 'password')

    expect(result.status).toBe('created')
    expect(result.account).toBeDefined()
    expect(result.account!.appleId).toBe('user@icloud.com')
    expect(result.settings).toBeDefined()
    expect(result.settings!.concurrency).toBe(3)
    expect(result.settings!.syncFrequency).toBe('manual')

    // 验证 DB 中确实写入账户
    const account = accountRepo.findByAppleId('user@icloud.com')
    expect(account).toBeDefined()
    expect(account!.status).toBe(1) // online

    // 默认设置已写入
    const settings = settingsRepo.get(account!.id)
    expect(settings).toBeDefined()
    expect(settings!.downloadDir).toBeDefined()
    expect(settings!.concurrency).toBe(3)

    // Token 已存入 keychain
    expect(keychainStore.has('user@icloud.com')).toBe(true)
  })

  test('duplicate appleId switches to existing account', async () => {
    const manager = createManager()
    const first = await manager.addAccount('user@icloud.com', 'password')

    const result = await manager.addAccount('user@icloud.com', 'password')

    expect(result.status).toBe('exists')
    expect(result.account).toBeDefined()
    expect(result.account!.id).toBe(first.account!.id)

    // 不得创建重复账户
    const allAccounts = accountRepo.list()
    expect(allAccounts).toHaveLength(1)
  })

  test('2FA verification creates the account through the same authentication flow', async () => {
    const manager = createManager(new FakeProvider({ authMode: '2fa', twoFAMode: 'success' }))

    expect((await manager.addAccount('user@icloud.com', 'password')).status).toBe('needs_2fa')
    const result = await manager.verify2FA('123456')

    expect(result.status).toBe('created')
    expect(accountRepo.findByAppleId('user@icloud.com')).toBeDefined()
  })

  test('2FA verification preserves remaining attempts for the renderer', async () => {
    const manager = createManager(new FakeProvider({ authMode: '2fa', twoFAMode: 'invalid_code' }))

    await manager.addAccount('user@icloud.com', 'password')
    const result = await manager.verify2FA('000000')

    expect(result).toMatchObject({
      status: 'needs_2fa',
      remainingAttempts: 2,
      error: { code: 'INVALID_2FA' },
    })
  })

  test('switching account preserves background tasks', async () => {
    const manager = createManager()
    const accA = await manager.addAccount('a@icloud.com', 'pwd')
    const accB = await manager.addAccount('b@icloud.com', 'pwd')

    // B 当前活跃；为 B 创建一个运行中下载任务
    downloadHistoryRepo.createTask(accB.account!.id, {
      id: 'task-running',
      targetDir: '/downloads/b',
      totalFiles: 10,
      status: 'running',
    })

    // 切换到 A，应保留 B 的后台任务
    const result = await manager.switchAccount(accA.account!.id)

    expect(result.status).toBe('switched')
    expect(result.backgroundTasks).toBeDefined()
  })

  test('remove rejects an account with a running download', async () => {
    const manager = createManager()
    const acc = await manager.addAccount('user@icloud.com', 'password')

    downloadHistoryRepo.createTask(acc.account!.id, {
      id: 'task-1',
      targetDir: '/downloads',
      totalFiles: 5,
      status: 'running',
    })

    await expect(manager.removeAccount(acc.account!.id)).rejects.toMatchObject({
      code: 'account:has_running_tasks',
    })
  })

  test('removing account deletes token but preserves index and history', async () => {
    const manager = createManager()
    const acc = await manager.addAccount('user@icloud.com', 'password')

    // 写入照片索引
    photoRepo.upsert(acc.account!.id, {
      id: 'photo-1',
      remoteId: 'remote-1',
      filename: 'photo.jpg',
      fileType: 'photo',
      mimeType: 'image/jpeg',
    })

    // 写入已完成下载历史（非运行中，可移除）
    downloadHistoryRepo.createTask(acc.account!.id, {
      id: 'task-1',
      targetDir: '/dl',
      totalFiles: 1,
      status: 'completed',
    })

    // 移除前 token 应存在
    expect(keychainStore.has('user@icloud.com')).toBe(true)

    await manager.removeAccount(acc.account!.id)

    // Token 已删除
    expect(keychainStore.has('user@icloud.com')).toBe(false)

    // 账户行保留但状态置为 removed(3)
    const account = accountRepo.findById(acc.account!.id)
    expect(account).toBeDefined()
    expect(account!.status).toBe(3)

    // 照片索引保留
    const photos = photoRepo.list(acc.account!.id, { page: 1, pageSize: 10 })
    expect(photos.items).toHaveLength(1)

    // 下载历史保留
    const tasks = downloadHistoryRepo.listTasks(acc.account!.id, {
      page: 1,
      pageSize: 10,
    })
    expect(tasks.items).toHaveLength(1)

    // 已移除账户不再出现在活跃列表中
    const activeList = manager.listAccounts()
    expect(activeList.find(a => a.id === acc.account!.id)).toBeUndefined()
  })
})
