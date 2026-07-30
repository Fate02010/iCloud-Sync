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

import { app, BrowserWindow, nativeImage, Notification, safeStorage, Tray } from 'electron'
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
import {
  TrayManager,
  type TrayLike,
  type TrayWindowLike,
} from '@electron/modules/system/tray-manager'
import {
  Notifier,
  type NotificationInstance,
} from '@electron/modules/system/notifier'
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
import { IPC_CHANNELS, MAIN_TO_RENDERER_CHANNELS } from '@shared/constants'
import type { DownloadResult, SyncResult } from '@shared/ipc-types'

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

/**
 * 系统通知派发：将主进程事件流映射到 Notifier 已定义的通知类型。
 * - DownloadResult.failedFiles > 0 -> download-partial-failed；否则 download-complete。
 * - SyncResult.newFiles -> sync-complete。
 * - AuthStatus === 'token_expired' -> 用当前活跃账号的 appleId 派 token-expired。
 * - 其他 channel 不派发（Notifier 自身也会拒绝未知 type，形成双重防御）。
 */
function routeToSystemNotifications(
  notifier: Notifier,
  channel: string,
  args: unknown[],
  getActiveAppleId: () => string | null,
): void {
  if (channel === IPC_CHANNELS.DOWNLOAD_COMPLETE) {
    const result = args[0]
    if (!isDownloadResult(result)) return
    if (result.failedFiles > 0) {
      notifier.send({
        type: 'download-partial-failed',
        completedFiles: result.completedFiles,
        failedFiles: result.failedFiles,
      })
    } else {
      // DownloadResult 不携带 targetDir；这里用空串触发 Notifier 的简化 body。
      notifier.send({
        type: 'download-complete',
        completedFiles: result.completedFiles,
        failedFiles: 0,
        targetDir: '',
      })
    }
    return
  }

  if (channel === IPC_CHANNELS.SYNC_COMPLETE) {
    const result = args[0]
    if (!isSyncResult(result)) return
    notifier.send({ type: 'sync-complete', newFiles: result.newFiles })
    return
  }

  if (channel === IPC_CHANNELS.AUTH_STATUS_CHANGED) {
    const status = args[0]
    if (status !== 'token_expired') return
    const appleId = getActiveAppleId()
    if (!appleId) return
    notifier.send({ type: 'token-expired', appleId })
  }
}

function isDownloadResult(value: unknown): value is DownloadResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'completedFiles' in value &&
    'failedFiles' in value &&
    typeof (value as { completedFiles: unknown }).completedFiles === 'number' &&
    typeof (value as { failedFiles: unknown }).failedFiles === 'number'
  )
}

function isSyncResult(value: unknown): value is SyncResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'newFiles' in value &&
    typeof (value as { newFiles: unknown }).newFiles === 'number'
  )
}

/** 通知渲染进程导航到指定路由；非业务事件，直接走 webContents.send。 */
function navigateRenderer(window: BrowserWindow, route: string): void {
  if (!window.isDestroyed()) {
    window.webContents.send('app:navigate', route)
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

  // 系统通知：基于事件流触发；导航直接走 webContents.send 而非业务 channel。
  const notifier = new Notifier({
    createNotification: (opts) => new Notification(opts) as NotificationInstance,
    navigate: (route) => navigateRenderer(window, route),
  })

  // 事件推送：校验 channel 后通过 webContents.send 发送，并派发到系统通知。
  const sendEvent = (channel: string, ...args: unknown[]): void => {
    if (!(MAIN_TO_RENDERER_CHANNELS as readonly string[]).includes(channel)) {
      logger.warn(`sendEvent: unknown event channel ${channel}`)
      return
    }
    if (!window.isDestroyed()) {
      window.webContents.send(channel, ...args)
    }
    routeToSystemNotifications(notifier, channel, args, () => {
      const active = accountManager.getCurrentAccount()
      return active?.appleId ?? null
    })
  }

  // 托盘：close 隐藏窗口驻留托盘，点击恢复聚焦，退出明确停止应用。
  const tray = new Tray(nativeImage.createEmpty())
  tray.setToolTip('iCloud Sync')
  const trayManager = new TrayManager({
    tray: tray as unknown as TrayLike,
    window: window as unknown as TrayWindowLike,
    // 下载引擎仍是 stub；后续接入实际 DownloadEngine 时改为调用 engine.pause/resume。
    pauseTask: () => {
      if (!window.isDestroyed()) {
        window.webContents.send(IPC_CHANNELS.DOWNLOAD_PAUSE)
      }
    },
    resumeTask: () => {
      if (!window.isDestroyed()) {
        window.webContents.send(IPC_CHANNELS.DOWNLOAD_RESUME)
      }
    },
    navigate: (route) => navigateRenderer(window, route),
    quitApp: () => app.quit(),
  })
  trayManager.attachCloseBehavior()
  trayManager.attachTrayClick()
  trayManager.update({ task: null, account: null })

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
