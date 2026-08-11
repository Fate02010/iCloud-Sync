import { describe, test, expect, beforeEach, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import { IPC_CHANNELS, MAIN_TO_RENDERER_CHANNELS } from '@shared/constants'
import type {
  AccountInfo,
  AuthResult,
  AuthStatus,
  DiskSpaceInfo,
  PreviewCacheLimitMB,
} from '@shared/ipc-types'
import type { ICloudProvider } from '@electron/platform/icloud-provider'

// --- Mock electron 在 vi.hoisted 中准备捕获容器，确保 mock 工厂可访问 ---
const { ipcHandlers, mockDialog, mockApp } = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (...args: unknown[]) => unknown>(),
  mockDialog: { showOpenDialog: vi.fn<(window: unknown, options: unknown) => Promise<{ canceled: boolean; filePaths: string[] }>>() },
  mockApp: { getPath: vi.fn<(name: string) => string>(() => '/tmp') },
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (...args: unknown[]) => unknown) => {
      if (ipcHandlers.has(channel)) {
        throw new Error(`ipcMain.handle: duplicate channel ${channel}`)
      }
      ipcHandlers.set(channel, fn)
    }),
    removeHandler: vi.fn((channel: string) => {
      ipcHandlers.delete(channel)
    }),
  },
  dialog: mockDialog,
  app: mockApp,
  BrowserWindow: vi.fn(),
}))

// --- mock 之后的导入 ---
import { registerHandlers } from '@electron/ipc/register-handlers'
import type { HandlerDeps } from '@electron/ipc/register-handlers'
import { SystemService } from '@electron/modules/system/system-service'
import { DownloadTargetPolicyError } from '@electron/modules/system/download-target-policy'

// --- 测试辅助 ---
function makeAccount(overloads: Partial<AccountInfo> = {}): AccountInfo {
  return {
    id: 'acc-1',
    appleId: 'user@icloud.com',
    displayName: 'User',
    status: 'online',
    isActive: true,
    ...overloads,
  }
}

function makeAuthResult(status: AuthStatus, overloads: Partial<AuthResult> = {}): AuthResult {
  return { status, ...overloads }
}

function makeDeps(overloads: Partial<HandlerDeps> = {}): HandlerDeps {
  const account = makeAccount()
  const accountManager = {
    getCurrentAccount: vi.fn(() => account),
    listAccounts: vi.fn(() => [account]),
    addAccount: vi.fn(async () => ({ status: 'created' as const, account })),
    verify2FA: vi.fn(async () => ({ status: 'created' as const, account })),
    addAuthorizedAccount: vi.fn(() => ({ status: 'exists' as const, account })),
    clearCurrentAccount: vi.fn(),
    switchAccount: vi.fn(async () => ({ status: 'switched' as const, account })),
    removeAccount: vi.fn(async () => ({ removed: true as const })),
  }
  const auth = {
    login: vi.fn(async () =>
      makeAuthResult('authenticated', {
        userInfo: {
          accountId: account.id,
          appleId: account.appleId,
          displayName: account.displayName,
        },
      }),
    ),
    verify2FA: vi.fn(async () => makeAuthResult('authenticated')),
    logout: vi.fn(async () => undefined),
  }
  const photoService = {
    list: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
    refresh: vi.fn(async () => undefined),
    summary: vi.fn(async () => ({ indexedItems: 0, indexedPhotos: 0, indexedVideos: 0, downloadedItems: 0, downloadedBytes: 0 })),
    albums: vi.fn(async () => []),
    thumbnail: vi.fn(async () => 'data:image/jpeg;base64,dGh1bWI='),
    detail: vi.fn(async () => ({
      id: 'photo-1',
      remoteId: 'remote-1',
      filename: 'photo.jpg',
      fileType: 'photo' as const,
      mimeType: 'image/jpeg',
      fileSize: 0,
      width: 0,
      height: 0,
      takenAt: '',
      downloaded: false,
      checksum: '',
      thumbnailUrl: '',
    })),
  }
  const downloadEngine = {
    start: vi.fn(async () => 'task-1'),
    recover: vi.fn(async () => undefined),
    pause: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    retryFailed: vi.fn(async () => undefined),
  }
  const syncManager = {
    start: vi.fn(async () => undefined),
    confirm: vi.fn(async () => 'sync-task-1'),
  }
  const deleteManager = {
    execute: vi.fn(async () => ({ total: 0, deleted: 0, failed: 0, errors: [] })),
  }
  const localMedia = {
    list: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
    summary: vi.fn(async () => ({ availableItems: 0, missingItems: 0, availableBytes: 0, lastCheckedAt: null })),
    scan: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
    redownload: vi.fn(async () => ({ taskId: 'local-task-1' })),
    clearRecords: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
    trash: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
    deleteBoth: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
    showInFolder: vi.fn(async () => undefined),
    capabilities: vi.fn(async () => ({ canDeleteCloud: false, reason: 'disabled' })),
  }
  const directBackup = {
    start: vi.fn(async () => ({ state: 'running' as const, volumeIdentity: 'volume-a' })),
    stop: vi.fn(() => undefined),
    status: vi.fn(async () => ({ state: 'running' as const, volumeIdentity: 'volume-a' })),
  }
  const systemService = new SystemService()
  const settingsRepo = {
    get: vi.fn(() => ({
      id: 'acc-1',
      accountId: 'acc-1',
      downloadDir: '/downloads',
      directoryStructure: 'year-month' as const,
      concurrency: 3,
      syncFrequency: 'manual' as const,
      lastSyncAt: null,
      theme: 'system' as const,
      language: 'zh-CN' as const,
      createdAt: '',
      updatedAt: '',
    })),
    upsert: vi.fn(),
  }
  const downloadHistoryRepo = {
    listTasks: vi.fn(() => ({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
    getTask: vi.fn(() => undefined),
    listItems: vi.fn(() => []),
  }
  const albumRepo = {
    list: vi.fn(() => []),
  }
  const provider = {
    getStorageInfo: vi.fn(async () => ({
      total: 100,
      used: 50,
      photos: 30,
      videos: 10,
      other: 10,
      free: 50,
    })),
  } as unknown as ICloudProvider
  const previewCache = {
    getLimitMB: vi.fn(async (): Promise<PreviewCacheLimitMB> => 2048),
    setLimitMB: vi.fn(async () => undefined),
    clear: vi.fn(async () => undefined),
  }
  const globalSettings = {
    get: vi.fn(() => undefined),
    set: vi.fn(),
  }
  const applyNetworkMode = vi.fn(async () => undefined)
  const sendEvent = vi.fn()

  return {
    auth,
    accountManager,
    photoService,
    downloadEngine,
    syncManager,
    deleteManager,
    localMedia,
    directBackup,
    systemService,
    settingsRepo,
    downloadHistoryRepo,
    albumRepo,
    provider,
    previewCache,
    globalSettings,
    applyNetworkMode,
    sendEvent,
    ...overloads,
  }
}

async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const handler = ipcHandlers.get(channel)
  if (!handler) {
    throw new Error(`no handler registered for ${channel}`)
  }
  return handler({} as IpcMainInvokeEvent, ...args)
}

beforeEach(() => {
  ipcHandlers.clear()
  vi.clearAllMocks()
})

// --- 通道注册测试 ---
describe('registerHandlers channel registration', () => {
  test('registers every contract invoke channel exactly once', () => {
    registerHandlers(makeDeps())
    const invokeChannels = (Object.values(IPC_CHANNELS) as string[]).filter(
      ch => !(MAIN_TO_RENDERER_CHANNELS as readonly string[]).includes(ch),
    )
    expect(invokeChannels.length).toBeGreaterThan(0)
    for (const ch of invokeChannels) {
      expect(ipcHandlers.has(ch)).toBe(true)
    }
    expect(ipcHandlers.size).toBe(invokeChannels.length)
  })

  test('throws when called twice (channels already registered)', () => {
    registerHandlers(makeDeps())
    expect(() => registerHandlers(makeDeps())).toThrow(/duplicate/)
  })
})

describe('registerHandlers recovery', () => {
  test('returns the validated restored session from the engine', async () => {
    const restored: AuthResult = {
      status: 'authenticated',
      userInfo: { accountId: 'acc-1', appleId: 'user@icloud.com', displayName: 'User' },
    }
    const restoreSession = vi.fn(async () => restored)
    const deps = makeDeps({ engine: {
      authorize: vi.fn(async () => undefined),
      completeAuthorization: vi.fn(async () => makeAuthResult('not_authenticated')),
      restoreSession,
    } as unknown as HandlerDeps['engine'] })
    registerHandlers(deps)

    await expect(invoke('auth:restore-session')).resolves.toEqual(restored)
    expect(restoreSession).toHaveBeenCalledOnce()
  })

  test('reports no restored session when the embedded engine is unavailable', async () => {
    registerHandlers(makeDeps())

    await expect(invoke('auth:restore-session')).resolves.toMatchObject({
      status: 'not_authenticated',
      error: { code: 'auth:engine_unavailable' },
    })
  })

  test('recovers unfinished tasks after a successful authenticated login', async () => {
    const deps = makeDeps()
    registerHandlers(deps)

    await expect(
      invoke(IPC_CHANNELS.AUTH_LOGIN, 'user@icloud.com', 'not-a-real-password'),
    ).resolves.toMatchObject({ status: 'authenticated' })

    expect(deps.downloadEngine.recover).toHaveBeenCalledWith('acc-1')
  })

  test('clears the embedded session when the active account logs out', async () => {
    const clearSession = vi.fn(async () => undefined)
    const deps = makeDeps({ engine: {
      authorize: vi.fn(async () => undefined),
      completeAuthorization: vi.fn(async () => makeAuthResult('not_authenticated')),
      clearSession,
    } })
    registerHandlers(deps)

    await expect(invoke(IPC_CHANNELS.AUTH_LOGOUT, 'acc-1')).resolves.toBeUndefined()

    expect(clearSession).toHaveBeenCalledOnce()
    expect(deps.accountManager.clearCurrentAccount).toHaveBeenCalledOnce()
  })
})

describe('registerHandlers preview cache validation', () => {
  test('accepts only documented cache limits through IPC', async () => {
    const deps = makeDeps()
    registerHandlers(deps)

    await expect(invoke(IPC_CHANNELS.PREVIEW_CACHE_SET_LIMIT, 2048)).resolves.toBeUndefined()
    expect(deps.previewCache.setLimitMB).toHaveBeenCalledWith(2048)
    await expect(invoke(IPC_CHANNELS.PREVIEW_CACHE_SET_LIMIT, 300))
      .rejects.toMatchObject({ code: 'preview-cache:invalid_limit' })
  })
})

describe('registerHandlers global network mode', () => {
  test('defaults an absent global network mode to direct without an active account', async () => {
    const deps = makeDeps()
    deps.accountManager.getCurrentAccount = vi.fn(() => null)
    registerHandlers(deps)

    await expect(invoke(IPC_CHANNELS.NETWORK_SETTINGS_GET)).resolves.toBe('direct')
    expect(deps.globalSettings.get).toHaveBeenCalledWith('network_mode')
  })

  test('applies a valid mode before persisting it', async () => {
    const deps = makeDeps()
    registerHandlers(deps)

    await expect(invoke(IPC_CHANNELS.NETWORK_SETTINGS_UPDATE, 'system')).resolves.toBeUndefined()
    expect(deps.applyNetworkMode).toHaveBeenCalledWith('system')
    expect(deps.globalSettings.set).toHaveBeenCalledWith('network_mode', 'system')
  })

  test('rejects an unrecognised network mode', async () => {
    registerHandlers(makeDeps())

    await expect(invoke(IPC_CHANNELS.NETWORK_SETTINGS_UPDATE, 'proxy-url'))
      .rejects.toMatchObject({ code: 'network:invalid_mode' })
  })
})

// --- download 校验测试 ---
describe('registerHandlers download validation', () => {
  test('download start rejects an empty file selection', async () => {
    registerHandlers(makeDeps())
    await expect(
      invoke(IPC_CHANNELS.DOWNLOAD_START, [], '/tmp'),
    ).rejects.toMatchObject({ code: 'download:invalid_request' })
  })

  test('download start rejects empty target directory', async () => {
    registerHandlers(makeDeps())
    await expect(
      invoke(IPC_CHANNELS.DOWNLOAD_START, ['file-1'], ''),
    ).rejects.toMatchObject({ code: 'download:invalid_request' })
  })

  test('download start rejects when not authenticated', async () => {
    const deps = makeDeps()
    deps.accountManager.getCurrentAccount = vi.fn(() => null)
    registerHandlers(deps)
    await expect(
      invoke(IPC_CHANNELS.DOWNLOAD_START, ['file-1'], '/tmp'),
    ).rejects.toMatchObject({ code: 'auth:not_authenticated' })
  })

  test('disk space query failure maps to download:dir_unavailable', async () => {
    const systemService = new SystemService({
      statFs: vi.fn(async () => {
        throw new Error('ENOENT')
      }),
      canWrite: vi.fn(),
      showDialog: vi.fn(),
    })
    registerHandlers(makeDeps({ systemService }))
    await expect(
      invoke(IPC_CHANNELS.DOWNLOAD_START, ['file-1'], '/missing'),
    ).rejects.toMatchObject({ code: 'download:dir_unavailable' })
  })

  test('path write access failure maps to download:permission_denied', async () => {
    const systemService = new SystemService({
      canWrite: (_path: string) => {
        const err = new Error('EACCES') as NodeJS.ErrnoException
        err.code = 'EACCES'
        throw err
      },
      statFs: vi.fn(async () => ({ bsize: 4096, bfree: 1000, blocks: 1000000 })),
      showDialog: vi.fn(),
    })
    registerHandlers(makeDeps({ systemService }))
    await expect(
      invoke(IPC_CHANNELS.DOWNLOAD_START, ['file-1'], '/no-perm'),
    ).rejects.toMatchObject({ code: 'download:permission_denied' })
  })
})

describe('registerHandlers direct backup', () => {
  test('starts the external whole-library agent with the active account identity', async () => {
    const deps = makeDeps()
    registerHandlers(deps)

    await expect(invoke('direct-backup:start', 'icloudpd', '/Volumes/Photo Backup/iCloud'))
      .resolves.toEqual({ state: 'running', volumeIdentity: 'volume-a' })

    expect(deps.directBackup.start).toHaveBeenCalledWith(
      'acc-1',
      'user@icloud.com',
      'icloudpd',
      '/Volumes/Photo Backup/iCloud',
    )
  })

  test('preserves a target-space error code for direct backup recovery guidance', async () => {
    const deps = makeDeps()
    deps.directBackup.start = vi.fn(async () => {
      throw new DownloadTargetPolicyError('download:insufficient_space', 'not enough space')
    })
    registerHandlers(deps)

    await expect(invoke('direct-backup:start', 'icloudpd', '/Volumes/Photo Backup/iCloud'))
      .rejects.toMatchObject({ code: 'download:insufficient_space' })
  })
})

// --- 分页参数校验测试 ---
describe('registerHandlers pagination validation', () => {
  test('photo list rejects non-positive page', async () => {
    registerHandlers(makeDeps())
    await expect(
      invoke(IPC_CHANNELS.PHOTO_LIST, { page: 0, pageSize: 20 }),
    ).rejects.toMatchObject({ code: 'photo:invalid_request' })
  })

  test('photo list rejects non-positive pageSize', async () => {
    registerHandlers(makeDeps())
    await expect(
      invoke(IPC_CHANNELS.PHOTO_LIST, { page: 1, pageSize: 0 }),
    ).rejects.toMatchObject({ code: 'photo:invalid_request' })
  })

  test('history list rejects non-positive pageSize', async () => {
    registerHandlers(makeDeps())
    await expect(
      invoke(IPC_CHANNELS.HISTORY_LIST, { page: 1, pageSize: -5 }),
    ).rejects.toMatchObject({ code: 'history:invalid_request' })
  })
})

describe('registerHandlers cloud library summary', () => {
  test('refreshes the full catalog for the active account', async () => {
    const deps = makeDeps()
    deps.photoService.refresh = vi.fn(async () => undefined)
    registerHandlers(deps)

    await expect(invoke(IPC_CHANNELS.PHOTO_REFRESH)).resolves.toBeUndefined()
    expect(deps.photoService.refresh).toHaveBeenCalledWith('acc-1')
  })

  test('returns the active account summary through the photo IPC contract', async () => {
    const deps = makeDeps()
    deps.photoService.summary = vi.fn(async () => ({
      indexedItems: 2,
      indexedPhotos: 1,
      indexedVideos: 1,
      downloadedItems: 1,
      downloadedBytes: 1024,
    }))
    registerHandlers(deps)

    await expect(invoke(IPC_CHANNELS.PHOTO_SUMMARY)).resolves.toEqual({
      indexedItems: 2,
      indexedPhotos: 1,
      indexedVideos: 1,
      downloadedItems: 1,
      downloadedBytes: 1024,
    })
    expect(deps.photoService.summary).toHaveBeenCalledWith('acc-1')
  })
})

// --- 并发范围校验测试 ---
describe('registerHandlers concurrency validation', () => {
  test('settings update rejects concurrency below 1', async () => {
    registerHandlers(makeDeps())
    await expect(
      invoke(IPC_CHANNELS.SETTINGS_UPDATE, { concurrency: 0 }),
    ).rejects.toMatchObject({ code: 'settings:invalid_request' })
  })

  test('settings update rejects concurrency above 5', async () => {
    registerHandlers(makeDeps())
    await expect(
      invoke(IPC_CHANNELS.SETTINGS_UPDATE, { concurrency: 6 }),
    ).rejects.toMatchObject({ code: 'settings:invalid_request' })
  })

  test('settings update accepts concurrency in range 1-5', async () => {
    const deps = makeDeps()
    registerHandlers(deps)
    await expect(
      invoke(IPC_CHANNELS.SETTINGS_UPDATE, { concurrency: 3 }),
    ).resolves.toBeUndefined()
    expect(deps.settingsRepo.upsert).toHaveBeenCalled()
  })

  test('settings update persists the selected directory structure', async () => {
    const deps = makeDeps()
    registerHandlers(deps)

    await expect(
      invoke(IPC_CHANNELS.SETTINGS_UPDATE, { directoryStructure: 'year-month-day' }),
    ).resolves.toBeUndefined()

    expect(deps.settingsRepo.upsert).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({ directoryStructure: 'year-month-day' }),
    )
  })

  test('settings update rejects an unsupported directory structure', async () => {
    registerHandlers(makeDeps())

    await expect(
      invoke(IPC_CHANNELS.SETTINGS_UPDATE, { directoryStructure: 'by-device' }),
    ).rejects.toMatchObject({ code: 'settings:invalid_request' })
  })

  test('settings update accepts a prototype theme', async () => {
    const deps = makeDeps()
    registerHandlers(deps)

    await expect(
      invoke(IPC_CHANNELS.SETTINGS_UPDATE, { theme: 'forest' }),
    ).resolves.toBeUndefined()
    expect(deps.settingsRepo.upsert).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({ theme: 'forest' }),
    )
  })

  test('settings update rejects an unsupported theme', async () => {
    registerHandlers(makeDeps())

    await expect(
      invoke(IPC_CHANNELS.SETTINGS_UPDATE, { theme: 'blue' }),
    ).rejects.toMatchObject({ code: 'settings:invalid_request' })
  })
})

// --- 未认证时业务请求被拒绝 ---
describe('registerHandlers unauthenticated rejection', () => {
  test('photo list rejects when no current account', async () => {
    const deps = makeDeps()
    deps.accountManager.getCurrentAccount = vi.fn(() => null)
    registerHandlers(deps)
    await expect(
      invoke(IPC_CHANNELS.PHOTO_LIST, { page: 1, pageSize: 20 }),
    ).rejects.toMatchObject({ code: 'auth:not_authenticated' })
  })

  test('photo summary rejects when no current account', async () => {
    const deps = makeDeps()
    deps.accountManager.getCurrentAccount = vi.fn(() => null)
    registerHandlers(deps)

    await expect(invoke(IPC_CHANNELS.PHOTO_SUMMARY))
      .rejects.toMatchObject({ code: 'auth:not_authenticated' })
  })

  test('sync start rejects when no current account', async () => {
    const deps = makeDeps()
    deps.accountManager.getCurrentAccount = vi.fn(() => null)
    registerHandlers(deps)
    await expect(
      invoke(IPC_CHANNELS.SYNC_START),
    ).rejects.toMatchObject({ code: 'auth:not_authenticated' })
  })
})

describe('registerHandlers full-library sync controls', () => {
  test('scopes run confirmation to the active account and rejects unknown runs', async () => {
    const deps = makeDeps()
    const status = vi.fn(async () => undefined)
    const confirmRun = vi.fn(async () => ({
      id: 'run-1',
      accountId: 'acc-1',
      mode: 'initial' as const,
      status: 'completed' as const,
      scannedFiles: 1,
      candidateFiles: 1,
      completedFiles: 1,
      failedFiles: 0,
      estimatedBytes: 1,
      downloadedBytes: 1,
      speed: 1,
      eta: 0,
    }))
    deps.syncManager = { ...deps.syncManager, status, confirmRun }
    registerHandlers(deps)

    await expect(invoke(IPC_CHANNELS.SYNC_CONFIRM, 'other-account-run'))
      .rejects.toMatchObject({ code: 'sync:not_found' })
    expect(status).toHaveBeenCalledWith('acc-1', 'other-account-run')
    expect(confirmRun).not.toHaveBeenCalled()
  })

  test('validates and forwards prepare, frequency, and target operations without renderer account ids', async () => {
    const deps = makeDeps()
    const prepare = vi.fn(async (_accountId: string, mode: 'initial' | 'incremental' | 'overwrite' = 'initial') => ({
      runId: 'run-1', mode, status: 'awaiting_confirmation' as const,
      scannedFiles: 1, candidateFiles: 1, candidatePhotos: 1, candidateVideos: 0,
      estimatedBytes: 10, targetFreeBytes: 100, reserveBytes: 5, overwriteExtraBytes: 0,
    }))
    const configureTarget = vi.fn(async (_accountId: string, targetDir: string) => ({
      accountId: 'acc-1', targetDir, targetVolumeIdentity: 'volume-a', syncFrequency: 'manual' as const,
      initialSyncCompleted: false, lastSuccessAt: null, createdAt: '', updatedAt: '',
    }))
    const setFrequency = vi.fn(async () => configureTarget('acc-1', '/downloads'))
    deps.syncManager = { ...deps.syncManager, prepare, configureTarget, setFrequency }
    registerHandlers(deps)

    await expect(invoke(IPC_CHANNELS.SYNC_PREPARE, 'incremental')).resolves.toMatchObject({ runId: 'run-1' })
    await expect(invoke(IPC_CHANNELS.SYNC_CONFIGURE_TARGET, '/downloads')).resolves.toMatchObject({ targetDir: '/downloads' })
    await expect(invoke(IPC_CHANNELS.SYNC_SET_FREQUENCY, 'daily')).resolves.toMatchObject({ syncFrequency: 'manual' })
    expect(prepare).toHaveBeenCalledWith('acc-1', 'incremental')
    expect(configureTarget).toHaveBeenCalledWith('acc-1', '/downloads')
    expect(setFrequency).toHaveBeenCalledWith('acc-1', 'daily')
    await expect(invoke(IPC_CHANNELS.SYNC_PREPARE, 'hourly'))
      .rejects.toMatchObject({ code: 'sync:invalid_mode' })
  })

  test('returns the active account backup summary without a renderer account id', async () => {
    const deps = makeDeps()
    const summary = vi.fn(async () => ({
      icloudCurrentItems: 3, backedUpCurrentItems: 1, retainedRemoteDeletedItems: 1,
      pendingItems: 1, failedItems: 0, lastCheckedAt: null,
    }))
    deps.syncManager = { ...deps.syncManager, summary }
    registerHandlers(deps)

    await expect(invoke(IPC_CHANNELS.SYNC_SUMMARY)).resolves.toMatchObject({ retainedRemoteDeletedItems: 1 })
    expect(summary).toHaveBeenCalledWith('acc-1')
  })
})

// --- 系统服务测试 ---
describe('registerHandlers system handlers', () => {
  test('system select-directory uses electron dialog', async () => {
    mockDialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/chosen/path'] })
    registerHandlers(makeDeps())
    const result = await invoke(IPC_CHANNELS.SYSTEM_SELECT_DIRECTORY)
    expect(mockDialog.showOpenDialog).toHaveBeenCalled()
    expect(result).toBe('/chosen/path')
  })

  test('system select-directory returns null when canceled', async () => {
    mockDialog.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
    registerHandlers(makeDeps())
    const result = await invoke(IPC_CHANNELS.SYSTEM_SELECT_DIRECTORY)
    expect(result).toBeNull()
  })

  test('system get-disk-space returns disk info', async () => {
    const systemService = new SystemService({
      statFs: vi.fn(async () => ({ bsize: 4096, bfree: 1000, blocks: 1000000 })),
      canWrite: vi.fn(),
      showDialog: vi.fn(),
    })
    registerHandlers(makeDeps({ systemService }))
    const result = (await invoke(IPC_CHANNELS.SYSTEM_GET_DISK_SPACE, '/tmp')) as DiskSpaceInfo
    expect(result).toMatchObject({
      total: expect.any(Number),
      free: expect.any(Number),
      used: expect.any(Number),
    })
    expect(result.total).toBe(4096 * 1000000)
    expect(result.free).toBe(4096 * 1000)
  })
})
