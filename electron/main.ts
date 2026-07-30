/**
 * Electron 主进程入口。
 *
 * 职责：在 app ready 后组合所有依赖（数据库、provider、业务模块、系统服务），
 * 注册 IPC handlers，并创建主窗口。
 *
 * 安全约束（不可放宽）：
 * - contextIsolation: true
 * - nodeIntegration: false
 * - 禁用 remote 模块
 */

import { app, BrowserWindow, safeStorage } from 'electron'
import { join } from 'node:path'
import { openDatabase } from '@electron/database/connection'
import { runMigrations } from '@electron/database/migrations/run-migrations'
import { AccountRepository } from '@electron/database/repositories/account-repo'
import { SettingsRepository } from '@electron/database/repositories/settings-repo'
import { DownloadHistoryRepository } from '@electron/database/repositories/download-history-repo'
import { AlbumRepository } from '@electron/database/repositories/album-repo'
import { ProviderFactory } from '@electron/platform/provider-factory'
import { AuthModule } from '@electron/modules/auth/auth-module'
import { AccountManager } from '@electron/modules/account/account-manager'
import { SystemService } from '@electron/modules/system/system-service'
import { SafeStorageKeychain } from '@electron/utils/keychain'
import { registerHandlers } from '@electron/ipc/register-handlers'
import type {
  HandlerDeps,
  PhotoApi,
  DownloadApi,
  SyncApi,
  DeleteApi,
} from '@electron/ipc/register-handlers'
import type { Logger } from '@electron/modules/auth/auth-types'
import { MAIN_TO_RENDERER_CHANNELS } from '@shared/constants'

let mainWindow: BrowserWindow | null = null

function createWindow(): BrowserWindow {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../dist/index.html'))
  }
  return mainWindow
}

/** 主进程最小日志实现；不记录 token/密码/cookie 等敏感字段（由调用方保证）。 */
function createLogger(): Logger {
  return {
    info: (m, ...a) => console.log(`[info] ${m}`, ...a),
    warn: (m, ...a) => console.warn(`[warn] ${m}`, ...a),
    error: (m, ...a) => console.error(`[error] ${m}`, ...a),
    debug: (m, ...a) => console.debug(`[debug] ${m}`, ...a),
  }
}

/** photo/download/sync/delete 业务模块尚未实现；以 stub 占位，调用时抛 not_implemented。 */
function notImplemented(name: string): never {
  throw new Error(`module not implemented: ${name}`)
}

function createPhotoServiceStub(): PhotoApi {
  return {
    list: async () => notImplemented('photo.list'),
    albums: async () => notImplemented('photo.albums'),
    thumbnail: async () => notImplemented('photo.thumbnail'),
    detail: async () => notImplemented('photo.detail'),
  }
}

function createDownloadEngineStub(): DownloadApi {
  return {
    start: async () => notImplemented('download.start'),
    pause: async () => notImplemented('download.pause'),
    resume: async () => notImplemented('download.resume'),
    cancel: async () => notImplemented('download.cancel'),
    retryFailed: async () => notImplemented('download.retryFailed'),
  }
}

function createSyncManagerStub(): SyncApi {
  return {
    start: async () => notImplemented('sync.start'),
    confirm: async () => notImplemented('sync.confirm'),
  }
}

function createDeleteManagerStub(): DeleteApi {
  return {
    execute: async () => notImplemented('delete.execute'),
  }
}

/** 组合所有依赖并注册 IPC handlers；在 app ready 后调用一次。 */
function bootstrap(window: BrowserWindow): void {
  const logger = createLogger()

  // 数据库
  const dbPath = join(app.getPath('userData'), 'icloud-sync.db')
  const db = openDatabase(dbPath)
  runMigrations(db)

  // 仓库
  const accountRepo = new AccountRepository(db)
  const settingsRepo = new SettingsRepository(db)
  const downloadHistoryRepo = new DownloadHistoryRepository(db)
  const albumRepo = new AlbumRepository(db)

  // Provider + Keychain + 业务模块
  const providerFactory = new ProviderFactory()
  const provider = providerFactory.create(process.platform)
  const keychain = new SafeStorageKeychain(safeStorage)
  const auth = new AuthModule({ provider, keychain, logger })
  const accountManager = new AccountManager({
    accountRepo,
    settingsRepo,
    downloadHistoryRepo,
    keychain,
    logger,
    createProvider: () => providerFactory.create(process.platform),
  })

  // 系统服务
  const systemService = new SystemService()
  systemService.setWindow(window)

  // 事件推送：校验 channel 后通过 webContents.send 发送
  const sendEvent = (channel: string, ...args: unknown[]): void => {
    if (!(MAIN_TO_RENDERER_CHANNELS as readonly string[]).includes(channel)) {
      logger.warn(`sendEvent: unknown event channel ${channel}`)
      return
    }
    if (!window.isDestroyed()) {
      window.webContents.send(channel, ...args)
    }
  }

  const deps: HandlerDeps = {
    auth,
    accountManager,
    photoService: createPhotoServiceStub(),
    downloadEngine: createDownloadEngineStub(),
    syncManager: createSyncManagerStub(),
    deleteManager: createDeleteManagerStub(),
    systemService,
    settingsRepo,
    downloadHistoryRepo,
    albumRepo,
    provider,
    sendEvent,
  }

  registerHandlers(deps)
}

app.whenReady().then(() => {
  const window = createWindow()
  bootstrap(window)
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})
