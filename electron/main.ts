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
 *
 * 测试注入入口：当环境变量 ICLOUD_SYNC_FAKE_PROVIDER=1 时启用 fake 模式，
 * 使用 FakeProvider 和内存业务模块替代真实依赖。生产构建不会读取此环境变量。
 */

import { app, BrowserWindow, nativeImage, Notification, safeStorage, shell, Tray } from 'electron'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDatabase } from '@electron/database/connection'
import { runMigrations } from '@electron/database/migrations/run-migrations'
import { AccountRepository } from '@electron/database/repositories/account-repo'
import { SettingsRepository } from '@electron/database/repositories/settings-repo'
import { GlobalSettingsRepository } from '@electron/database/repositories/global-settings-repo'
import { DownloadHistoryRepository } from '@electron/database/repositories/download-history-repo'
import { AlbumRepository } from '@electron/database/repositories/album-repo'
import { CatalogRepository } from '@electron/database/repositories/catalog-repo'
import { PhotoIndexRepository } from '@electron/database/repositories/photo-index-repo'
import { EncryptedSecretRepository } from '@electron/database/repositories/encrypted-secret-repo'
import { SyncProfileRepository } from '@electron/database/repositories/sync-profile-repo'
import { SyncRunRepository } from '@electron/database/repositories/sync-run-repo'
import { SyncItemRepository } from '@electron/database/repositories/sync-item-repo'
import { ProviderFactory } from '@electron/platform/provider-factory'
import { FakeProvider, type FakeAuthMode, type FakeTwoFAMode } from '@electron/platform/fake-provider'
import type { ICloudProvider } from '@electron/platform/icloud-provider'
import { AuthModule } from '@electron/modules/auth/auth-module'
import { AccountManager } from '@electron/modules/account/account-manager'
import { SystemService } from '@electron/modules/system/system-service'
import {
  TrayManager,
  type TrayState,
  type TrayLike,
  type TrayWindowLike,
} from '@electron/modules/system/tray-manager'
import {
  Notifier,
  type NotificationInstance,
} from '@electron/modules/system/notifier'
import { SafeStorageKeychain } from '@electron/utils/keychain'
import { FileLogger } from '@electron/utils/file-logger'
import { DiskPreviewCache } from '@electron/utils/preview-cache'
import { isFakeProviderEnabled } from '@electron/utils/runtime-mode'
import { resolveTrayIconPath } from '@electron/utils/tray-icon'
import { resolveUserDataPath } from '@electron/utils/user-data-path'
import { configureSingleInstance, startApplication } from '@electron/modules/system/application-startup'
import { resolveEmbeddedEnginePath } from '@electron/modules/engine/embedded-engine-path'
import { startEmbeddedEngine, type EmbeddedEngineProcess } from '@electron/modules/engine/embedded-engine-process'
import { EmbeddedEngineSessionStore } from '@electron/modules/engine/embedded-engine-session'
import { restoreEmbeddedSession } from '@electron/modules/engine/embedded-session-restore'
import { EmbeddedEngineClientError, LoopbackEmbeddedEngineClient } from '@electron/modules/engine/embedded-engine-client'
import type { EmbeddedAuthorizationFailure, EmbeddedEngineClient } from '@electron/modules/engine/engine-types'
import { EmbeddedEngineProvider } from '@electron/platform/embedded-engine-provider'
import { PhotoService } from '@electron/modules/photo/photo-service'
import { CloudCatalogCoordinator } from '@electron/modules/photo/cloud-catalog-coordinator'
import { DownloadEngine } from '@electron/modules/download/download-engine'
import { FileWriter } from '@electron/modules/download/file-writer'
import { IcloudPdBackupAgent } from '@electron/modules/download/direct-backup-agent'
import { DirectBackupManager } from '@electron/modules/download/direct-backup-manager'
import { SyncManager } from '@electron/modules/sync/sync-manager'
import { SyncScheduler } from '@electron/modules/sync/sync-scheduler'
import { BackupSummaryService } from '@electron/modules/sync/backup-summary-service'
import { DeleteManager } from '@electron/modules/delete/delete-manager'
import { deletePhotosIndividually } from '@electron/modules/delete/delete-provider-adapter'
import { LocalMediaManager } from '@electron/modules/local-media/local-media-manager'
import { createLocalMediaFileGateway } from '@electron/modules/local-media/local-media-file-gateway'
import type { LocalMediaFileGateway } from '@electron/modules/local-media/local-media-types'
import { registerHandlers } from '@electron/ipc/register-handlers'
import type {
  AuthApi,
  HandlerDeps,
  PhotoApi,
  DownloadApi,
  DirectBackupApi,
  SyncApi,
  DeleteApi,
  LocalMediaApi,
} from '@electron/ipc/register-handlers'
import type { Keychain, Logger } from '@electron/modules/auth/auth-types'
import {
  DEFAULT_PREVIEW_CACHE_MAX_MB,
  IPC_CHANNELS,
  MAIN_TO_RENDERER_CHANNELS,
  PREVIEW_CACHE_LIMITS_MB,
} from '@shared/constants'
import type {
  Album,
  AuthResult,
  DeleteResult,
  DownloadResult,
  DownloadProgress,
  PaginatedResult,
  PhotoDetail,
  PhotoListOptions,
  PhotoMetadata,
  StorageInfo,
  SyncResult,
  SyncProfile,
  SyncPreparation,
  SyncRunSnapshot,
  SyncFrequency,
  SyncMode,
  PreviewCacheLimitMB,
  NetworkMode,
} from '@shared/ipc-types'

/** ESM 下 __dirname 不再自动注入；用 import.meta.url 推导。 */
const __dirname = dirname(fileURLToPath(import.meta.url))

/** 是否启用 fake provider 模式；仅允许未打包的显式测试运行启用。 */
const isFakeMode = isFakeProviderEnabled(app.isPackaged, process.env.ICLOUD_SYNC_FAKE_PROVIDER)

// Persist credentials and user data outside the install bundle on both macOS and Windows.
// Fake E2E runs use an isolated user-data root so Electron's single-instance lock
// cannot leak between parallel test databases or a previous crashed test process.
const fakeUserDataRoot = isFakeMode && process.env.ICLOUD_SYNC_FAKE_DB_DIR
  ? join(process.env.ICLOUD_SYNC_FAKE_DB_DIR, 'user-data')
  : null
app.setPath('userData', fakeUserDataRoot ?? resolveUserDataPath(app.getPath('appData')))

// Fake 模式（E2E 测试）下 GPU 沙箱在受控环境无法初始化，会导致 GPU 进程反复崩溃并使
// 整个应用 FATAL 退出。提前关闭硬件加速以避免启动 GPU 进程；必须在 app ready 前调用。
if (isFakeMode) {
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch('no-sandbox')
}

let mainWindow: BrowserWindow | null = null
let fileLogger: FileLogger | null = null
let isFlushingLogs = false
let trayManager: TrayManager | null = null
let directBackupManager: DirectBackupManager | null = null
let embeddedEngine: EmbeddedEngineProcess | null = null
let embeddedEngineClient: Promise<EmbeddedEngineClient> | null = null
let embeddedEngineSessionStore: EmbeddedEngineSessionStore | null = null
let embeddedEngineRuntimeDirectory: string | null = null
let syncScheduler: SyncScheduler | null = null
let activeNetworkMode: NetworkMode = 'direct'
let trayState: TrayState = { task: null, account: null }

function createWindow(): BrowserWindow {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  return mainWindow
}

async function loadRenderer(window: BrowserWindow): Promise<void> {
  if (process.env.VITE_DEV_SERVER_URL) {
    await window.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    await window.loadFile(join(__dirname, '../dist/index.html'))
  }
  if (!window.isDestroyed()) window.show()
}

function focusExistingWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.focus()
}

/** 生产环境持续落盘；debug 仅在未打包的诊断环境写入。 */
function createLogger(): FileLogger {
  fileLogger = new FileLogger({
    logDir: join(app.getPath('userData'), 'logs'),
    diagnosticsEnabled: !app.isPackaged,
  })
  return fileLogger
}

async function archiveEmbeddedEngineSession(logger: FileLogger): Promise<void> {
  if (!embeddedEngineSessionStore || !embeddedEngineRuntimeDirectory) return
  try {
    await embeddedEngineSessionStore.archive(embeddedEngineRuntimeDirectory)
    logger.info('embedded engine session archived', {
      module: 'embedded-engine', operation: 'session-archive', outcome: 'succeeded',
    })
  } catch (error) {
    logger.warn('embedded engine session archive failed', {
      module: 'embedded-engine', operation: 'session-archive', outcome: 'failed',
      errorCode: error instanceof Error ? error.name : 'unknown',
    })
  }
}

async function clearEmbeddedEngineSession(logger: FileLogger): Promise<void> {
  if (!embeddedEngineSessionStore) return
  await embeddedEngineSessionStore.clear()
  logger.info('embedded engine session cleared', {
    module: 'embedded-engine', operation: 'session-clear', outcome: 'succeeded',
  })
}

async function stopEmbeddedEngine(): Promise<void> {
  if (fileLogger) await archiveEmbeddedEngineSession(fileLogger)
  embeddedEngine?.stop()
  embeddedEngine = null
  embeddedEngineClient = null
  if (embeddedEngineSessionStore && embeddedEngineRuntimeDirectory) {
    await embeddedEngineSessionStore.removeRuntimeDirectory(embeddedEngineRuntimeDirectory)
  }
  embeddedEngineRuntimeDirectory = null
}

function networkModeFromValue(value: string | undefined): NetworkMode {
  return value === 'system' ? 'system' : 'direct'
}

function currentEmbeddedEngineClient(): Promise<EmbeddedEngineClient> {
  if (!embeddedEngineClient) return Promise.reject(new Error('embedded engine is unavailable'))
  return embeddedEngineClient
}

async function startEmbeddedEngineWithMode(networkMode: NetworkMode, logger: FileLogger): Promise<void> {
  if (!embeddedEngineSessionStore) throw new Error('embedded engine session store is unavailable')
  const runtimeDirectory = await embeddedEngineSessionStore.createRuntimeDirectory()
  const engine = startEmbeddedEngine(resolveEmbeddedEnginePath({
    isPackaged: true,
    resourcesPath: process.resourcesPath,
    platform: process.platform,
    arch: process.arch,
  }), { dataDirectory: runtimeDirectory, networkMode })
  const client = engine.ready.then(({ port }) => new LoopbackEmbeddedEngineClient(port, engine.clientToken))
  try {
    await engine.ready
  } catch (error) {
    engine.stop()
    await embeddedEngineSessionStore.removeRuntimeDirectory(runtimeDirectory)
    throw error
  }
  embeddedEngineRuntimeDirectory = runtimeDirectory
  embeddedEngine = engine
  embeddedEngineClient = client
  activeNetworkMode = networkMode
  logger.info('embedded media engine started', {
    module: 'embedded-engine', operation: 'start', outcome: 'succeeded', networkMode,
  })
}

async function restartEmbeddedEngineForNetworkMode(networkMode: NetworkMode, logger: FileLogger): Promise<void> {
  if (!app.isPackaged || !embeddedEngineSessionStore) return
  if (networkMode === activeNetworkMode && embeddedEngineClient) return
  const previousMode = activeNetworkMode
  await stopEmbeddedEngine()
  try {
    await startEmbeddedEngineWithMode(networkMode, logger)
  } catch (error) {
    try {
      await startEmbeddedEngineWithMode(previousMode, logger)
    } catch (recoveryError) {
      logger.error('embedded media engine recovery failed', {
        module: 'embedded-engine', operation: 'network-mode-recovery', outcome: 'failed',
        errorCode: recoveryError instanceof Error ? recoveryError.name : 'unknown',
      })
    }
    logger.warn('embedded media engine network mode switch failed', {
      module: 'embedded-engine', operation: 'network-mode-switch', outcome: 'failed', networkMode,
      errorCode: error instanceof Error ? error.name : 'unknown',
    })
    throw new Error('network:engine_restart_failed', { cause: error })
  }
}

function createTrayImage() {
  const image = nativeImage.createFromPath(resolveTrayIconPath({
    platform: process.platform,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    devRoot: join(__dirname, '..'),
  }))
  if (process.platform === 'darwin') image.setTemplateImage(true)
  return image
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

function isDownloadProgress(value: unknown): value is DownloadProgress {
  return (
    typeof value === 'object' &&
    value !== null &&
    'taskId' in value &&
    'totalFiles' in value &&
    'completedFiles' in value &&
    'failedFiles' in value &&
    'totalBytes' in value &&
    'downloadedBytes' in value &&
    'speed' in value &&
    typeof (value as { taskId: unknown }).taskId === 'string'
  )
}

function updateTrayForEvent(channel: string, args: unknown[]): void {
  if (!trayManager) return
  if (channel === IPC_CHANNELS.DOWNLOAD_PROGRESS && isDownloadProgress(args[0])) {
    const progress = args[0]
    trayState = {
      ...trayState,
      task: {
        taskId: progress.taskId,
        totalFiles: progress.totalFiles,
        completedFiles: progress.completedFiles,
        failedFiles: progress.failedFiles,
        downloadedBytes: progress.downloadedBytes,
        totalBytes: progress.totalBytes,
        speed: progress.speed,
        status: trayState.task?.taskId === progress.taskId ? trayState.task.status : 'running',
      },
    }
  }
  if (channel === IPC_CHANNELS.DOWNLOAD_COMPLETE && isDownloadResult(args[0])) {
    if (trayState.task?.taskId === args[0].taskId) {
      trayState = { ...trayState, task: null }
    }
  }
  trayManager.update(trayState)
}

/** 通知渲染进程导航到指定路由；非业务事件，直接走 webContents.send。 */
function navigateRenderer(window: BrowserWindow, route: string): void {
  if (!window.isDestroyed()) {
    window.webContents.send('app:navigate', route)
  }
}

// ============================================================================
// Fake 模式实现（仅当 ICLOUD_SYNC_FAKE_PROVIDER=1 时启用）
// ============================================================================

/** Fake 模式默认照片列表；与 tests/fixtures/fake-provider-data.ts 保持一致。 */
const FAKE_PHOTOS: PhotoMetadata[] = [
  {
    id: 'ph-001',
    remoteId: 'r-001',
    filename: 'sunset.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 2_400_000,
    width: 4032,
    height: 3024,
    takenAt: '2025-06-15T18:30:00Z',
    downloaded: false,
  },
  {
    id: 'ph-002',
    remoteId: 'r-002',
    filename: 'portrait.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 1_800_000,
    width: 3024,
    height: 4032,
    takenAt: '2025-06-16T10:00:00Z',
    downloaded: true,
  },
  {
    id: 'ph-003',
    remoteId: 'r-003',
    filename: 'clip.mov',
    fileType: 'video',
    mimeType: 'video/quicktime',
    fileSize: 12_500_000,
    width: 1920,
    height: 1080,
    takenAt: '2025-06-17T12:00:00Z',
    downloaded: false,
  },
  {
    id: 'ph-004',
    remoteId: 'r-004',
    filename: 'garden.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 980_000,
    width: 2048,
    height: 1536,
    takenAt: '2025-06-18T08:15:00Z',
    downloaded: true,
  },
]

function fakeCatalogDuplicateObservations(): PhotoMetadata[] {
  const unique = Array.from({ length: 25 }, (_, index): PhotoMetadata => ({
    id: `catalog-${index + 1}`,
    remoteId: `catalog-remote-${index + 1}`,
    filename: `catalog-${index + 1}.jpg`,
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 1_000 + index,
    width: 100,
    height: 100,
    takenAt: `2026-07-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
    downloaded: false,
  }))
  return [...unique.slice(0, 20), unique[19], ...unique.slice(20)]
}

const FAKE_ALBUMS: Album[] = [
  { id: 'alb-001', remoteId: 'ralb-001', name: 'Recents', photoCount: FAKE_PHOTOS.length, source: 'smart' },
  { id: 'alb-002', remoteId: 'ralb-002', name: 'Favorites', photoCount: 2, source: 'user' },
]

const FAKE_STORAGE: StorageInfo = {
  total: 200 * 1024 * 1024 * 1024,
  used: 87 * 1024 * 1024 * 1024,
  photos: 42 * 1024 * 1024 * 1024,
  videos: 35 * 1024 * 1024 * 1024,
  other: 10 * 1024 * 1024 * 1024,
  free: 113 * 1024 * 1024 * 1024,
}

/** 从环境变量读取 FakeProvider 行为开关并创建共享实例。 */
function createFakeProviderFromEnv(): FakeProvider {
  const authMode = (process.env.ICLOUD_SYNC_FAKE_AUTH_MODE ?? 'immediate') as FakeAuthMode
  const twoFAMode = (process.env.ICLOUD_SYNC_FAKE_2FA_MODE ?? 'success') as FakeTwoFAMode
  const injectNetworkError = process.env.ICLOUD_SYNC_FAKE_NETWORK_ERROR === '1'
  const injectDownloadError = process.env.ICLOUD_SYNC_FAKE_DOWNLOAD_ERROR === '1'
  const deleteFailureRaw = process.env.ICLOUD_SYNC_FAKE_DELETE_FAILURE_IDS
  const deleteFailureIds = new Set<string>(
    deleteFailureRaw ? deleteFailureRaw.split(',').map(s => s.trim()).filter(Boolean) : [],
  )
  const tokenExpired = process.env.ICLOUD_SYNC_FAKE_TOKEN_EXPIRED === '1'
  const catalogDuplicates = process.env.ICLOUD_SYNC_FAKE_CATALOG_DUPLICATES === '1'
  return new FakeProvider({
    photos: catalogDuplicates ? fakeCatalogDuplicateObservations() : FAKE_PHOTOS,
    albums: FAKE_ALBUMS,
    storageInfo: FAKE_STORAGE,
    authMode,
    twoFAMode,
    injectNetworkError,
    injectDownloadError,
    deleteFailureIds,
    tokenExpired,
    cursorPageMaxSize: catalogDuplicates ? 20 : undefined,
    fullScanPageDelayMs: catalogDuplicates ? 2_000 : 0,
  })
}

/**
 * Fake 认证适配器：绕过 AuthModule 的 currentAppleId 检查，直接调用 FakeProvider。
 *
 * 背景：AuthModule.verify2FA 要求 currentAppleId 已被 login 设置，但
 * AccountManager.addAccount 内部创建临时 AuthModule 实例，与 deps.auth 不是同一个。
 * Fake 模式下使用此适配器，让 verify2FA 直接走 FakeProvider（后者在 authenticate 时
 * 已记录 currentAppleId），从而让 2FA 流程能完整跑通。
 */
function createFakeAuth(fakeProvider: FakeProvider, keychain: Keychain, logger: Logger): AuthApi {
  let currentAppleId: string | null = null
  return {
    async login(appleId: string, password: string): Promise<AuthResult> {
      // Token 过期场景：模拟已过期会话，登录直接返回 token_expired 错误。
      if (process.env.ICLOUD_SYNC_FAKE_TOKEN_EXPIRED === '1') {
        logger.info('fake auth: token expired scenario', { appleId })
        return {
          status: 'not_authenticated',
          error: { code: 'auth:token_expired', message: 'session expired' },
        }
      }
      currentAppleId = appleId
      logger.info('fake auth login', { appleId })
      const result = await fakeProvider.authenticate(appleId, password)
      if (result.status === 'authenticated' && result.userInfo) {
        keychain.saveToken(appleId, 'fake-session-token')
      }
      return result
    },
    async verify2FA(code: string): Promise<AuthResult> {
      // 直接走 FakeProvider.verify2FA，不检查 currentAppleId（FakeProvider 内部已记录）
      const result = await fakeProvider.verify2FA(code)
      if (result.status === 'authenticated' && result.userInfo) {
        const appleId = result.userInfo.appleId || currentAppleId
        if (appleId) {
          keychain.saveToken(appleId, 'fake-session-token')
        }
      }
      return result
    },
    async logout(): Promise<void> {
      if (currentAppleId) {
        keychain.deleteToken(currentAppleId)
        currentAppleId = null
      }
    },
  }
}

/** Fake PhotoService：从 FakeProvider 读取照片/相册，支持分页。 */
interface FakeLocalMediaFixture {
  repo: PhotoIndexRepository
  root: string
  seededAccounts: Set<string>
}

function seedFakeLocalMediaFixture(
  accountId: string,
  fixture: FakeLocalMediaFixture,
): void {
  const seededAccounts = fixture.seededAccounts
  if (seededAccounts.has(accountId)) return
  seededAccounts.add(accountId)

  const accountRoot = join(fixture.root, accountId)
  mkdirSync(accountRoot, { recursive: true })
  const availablePath = join(accountRoot, 'portrait.jpg')
  const missingPath = join(accountRoot, 'garden.jpg')
  if (!existsSync(availablePath)) {
    writeFileSync(availablePath, Buffer.from('fake-managed-media'))
  }

  const available = FAKE_PHOTOS.find(photo => photo.id === 'ph-002')
  const missing = FAKE_PHOTOS.find(photo => photo.id === 'ph-004')
  if (!available || !missing) return

  fixture.repo.upsert(accountId, { ...available, localPath: availablePath, downloaded: true })
  fixture.repo.upsert(accountId, { ...missing, localPath: missingPath, downloaded: true })
  fixture.repo.setLocalFileStatus(accountId, missing.id, 'missing', new Date().toISOString())
}

/** Fake 本地文件网关：只跟踪隔离夹具的状态，不访问系统废纸篓或删除磁盘文件。 */
function createFakeLocalMediaFileGateway(): LocalMediaFileGateway {
  const trashedPaths = new Set<string>()
  return {
    async inspect(path: string): Promise<'available' | 'missing'> {
      return trashedPaths.has(path) || !existsSync(path) ? 'missing' : 'available'
    },
    async trashItem(path: string): Promise<void> {
      if (!existsSync(path)) throw new Error('fake: local file is missing')
      trashedPaths.add(path)
    },
    async showItemInFolder(path: string): Promise<void> {
      if (!existsSync(path) || trashedPaths.has(path)) throw new Error('fake: local file is missing')
    },
  }
}

function createFakePhotoService(
  fakeProvider: FakeProvider,
  fixture?: FakeLocalMediaFixture,
): PhotoApi {
  return {
    async list(accountId: string, options: PhotoListOptions): Promise<PaginatedResult<PhotoMetadata>> {
      if (fixture) seedFakeLocalMediaFixture(accountId, fixture)
      const all = await fakeProvider.getPhotoList(accountId, options)
      const start = (options.page - 1) * options.pageSize
      const end = start + options.pageSize
      const items = all.slice(start, end)
      return {
        items,
        total: all.length,
        page: options.page,
        pageSize: options.pageSize,
        totalPages: Math.max(1, Math.ceil(all.length / options.pageSize)),
      }
    },
    async refresh(accountId: string): Promise<void> {
      await fakeProvider.getPhotoList(accountId, { page: 1, pageSize: 10_000, accountId })
    },
    async summary(accountId: string) {
      const all = await fakeProvider.getPhotoList(accountId, { page: 1, pageSize: 10_000 })
      const downloaded = all.filter(photo => photo.downloaded)
      return {
        indexedItems: all.length,
        indexedPhotos: all.filter(photo => photo.fileType === 'photo').length,
        indexedVideos: all.filter(photo => photo.fileType === 'video').length,
        downloadedItems: downloaded.length,
        downloadedBytes: downloaded.reduce((total, photo) => total + photo.fileSize, 0),
      }
    },
    async albums(accountId: string): Promise<Album[]> {
      return await fakeProvider.getAlbumList(accountId)
    },
    async thumbnail(_accountId: string, photoId: string): Promise<string> {
      const thumbnail = await fakeProvider.getThumbnail(photoId)
      return `data:image/jpeg;base64,${thumbnail.toString('base64')}`
    },
    async detail(accountId: string, photoId: string): Promise<PhotoDetail> {
      const all = await fakeProvider.getPhotoList(accountId, { page: 1, pageSize: 1000 })
      const photo = all.find(p => p.id === photoId)
      if (!photo) throw new Error(`photo ${photoId} not found`)
      return { ...photo, checksum: 'fake-checksum', thumbnailUrl: '' }
    },
  }
}

function createFakeCatalogPhotoService(
  fakeProvider: FakeProvider,
  photoRepo: PhotoIndexRepository,
  albumRepo: AlbumRepository,
  catalogRepo: CatalogRepository,
  previewCache: DiskPreviewCache,
  sendEvent: (channel: string, ...args: unknown[]) => void,
): PhotoApi {
  const catalog = new CloudCatalogCoordinator({
    provider: fakeProvider,
    photoRepo,
    catalogRepo,
    onProgress: (accountId, catalogSnapshot) => {
      sendEvent(IPC_CHANNELS.PHOTO_CATALOG_PROGRESS, { accountId, catalog: catalogSnapshot })
    },
  })
  const photos = new PhotoService({ photoRepo, albumRepo, provider: fakeProvider, previewCache, coordinator: catalog })
  return {
    list: (accountId, options) => photos.getPhotoList(accountId, options),
    refresh: accountId => photos.refreshCatalog(accountId),
    summary: async accountId => photos.getSummary(accountId),
    albums: accountId => photos.getAlbums(accountId),
    thumbnail: (accountId, photoId) => photos.getThumbnail(accountId, photoId),
    detail: (accountId, photoId) => photos.getPhotoDetail(accountId, photoId),
  }
}

function createFakeLocalMediaPhotoSource(
  fixture: FakeLocalMediaFixture,
): Pick<PhotoIndexRepository, 'findById' | 'listLocalMedia' | 'listDownloadedForVerification' | 'getLocalMediaSummary' | 'setLocalFileStatus' | 'clearLocalRecord'> {
  const ensureFixture = (accountId: string): void => seedFakeLocalMediaFixture(accountId, fixture)
  return {
    listLocalMedia: (accountId, options) => {
      ensureFixture(accountId)
      return fixture.repo.listLocalMedia(accountId, options)
    },
    listDownloadedForVerification: (accountId, options) => {
      ensureFixture(accountId)
      return fixture.repo.listDownloadedForVerification(accountId, options)
    },
    getLocalMediaSummary: (accountId) => {
      ensureFixture(accountId)
      return fixture.repo.getLocalMediaSummary(accountId)
    },
    findById: (accountId, id) => fixture.repo.findById(accountId, id),
    setLocalFileStatus: (accountId, id, status, checkedAt) => fixture.repo.setLocalFileStatus(accountId, id, status, checkedAt),
    clearLocalRecord: (accountId, id) => fixture.repo.clearLocalRecord(accountId, id),
  }
}

interface FakeTaskState {
  accountId: string
  fileIds: string[]
  targetDir: string
  paused: boolean
  cancelled: boolean
}

/** Fake DownloadEngine：模拟下载进度、暂停、恢复、失败重试，通过事件推送状态。 */
function createFakeDownloadEngine(
  fakeProvider: FakeProvider,
  sendEvent: (channel: string, ...args: unknown[]) => void,
): DownloadApi {
  const tasks = new Map<string, FakeTaskState>()

  // 启动恢复场景：模拟应用重启后存在未完成任务的进度推送。
  // downloadStore 收到未知 taskId 时会标记为 paused 并加入 recoveredTaskIds。
  // 重复推送以确保 download-view 挂载并注册事件监听后仍能收到（登录+导航耗时可能超过单次延迟）。
  if (process.env.ICLOUD_SYNC_FAKE_RECOVERED_TASK === '1') {
    let recoveredCount = 0
    const recoveredInterval = setInterval(() => {
      recoveredCount++
      sendEvent(IPC_CHANNELS.DOWNLOAD_PROGRESS, {
        taskId: 'recovered-task-001',
        totalFiles: 5,
        completedFiles: 2,
        failedFiles: 0,
        totalBytes: 5_000_000,
        downloadedBytes: 2_000_000,
        speed: 500_000,
        eta: 6,
        currentFile: 'file-3.jpg',
      })
      // 推送 8 次（约 4 秒）后停止，足够覆盖登录+导航耗时
      if (recoveredCount >= 8) {
        clearInterval(recoveredInterval)
      }
    }, 500)
  }

  async function runFakeDownload(taskId: string): Promise<void> {
    const state = tasks.get(taskId)
    if (!state) return
    const { fileIds } = state
    const totalFiles = fileIds.length
    const totalBytes = 1_000_000 * totalFiles
    let completedFiles = 0
    let failedFiles = 0
    let downloadedBytes = 0

    for (const fileId of fileIds) {
      const current = tasks.get(taskId)
      if (!current || current.cancelled) return
      // 等待暂停解除
      while (current.paused && !current.cancelled) {
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      if (current.cancelled) return

      await new Promise(resolve => setTimeout(resolve, 60))
      try {
        const stream = await fakeProvider.downloadOriginal(fileId)
        stream.on('data', () => {})
        stream.on('end', () => {})
        stream.on('error', () => {})
        stream.resume()
        completedFiles++
        downloadedBytes += 1_000_000
      } catch {
        failedFiles++
        sendEvent(IPC_CHANNELS.DOWNLOAD_ERROR, {
          taskId,
          fileId,
          filename: fileId,
          error: 'fake: download error',
          retryCount: 0,
        })
      }

      sendEvent(IPC_CHANNELS.DOWNLOAD_PROGRESS, {
        taskId,
        totalFiles,
        completedFiles,
        failedFiles,
        totalBytes,
        downloadedBytes,
        speed: 1_000_000,
        eta: Math.max(0, (totalFiles - completedFiles - failedFiles) * 0.1),
        currentFile: fileId,
      })
    }

    const finalState = tasks.get(taskId)
    if (!finalState || finalState.cancelled) return
    sendEvent(IPC_CHANNELS.DOWNLOAD_COMPLETE, {
      taskId,
      totalFiles,
      completedFiles,
      failedFiles,
      totalBytes,
      duration: 1.0,
    })
  }

  return {
    async start(accountId: string, fileIds: string[], targetDir: string): Promise<string> {
      const taskId = randomUUID()
      tasks.set(taskId, { accountId, fileIds, targetDir, paused: false, cancelled: false })
      void runFakeDownload(taskId)
      return taskId
    },
    async recover(_accountId: string): Promise<void> {
      return undefined
    },
    async pause(_accountId: string, taskId: string): Promise<void> {
      const state = tasks.get(taskId)
      if (state) state.paused = true
    },
    async resume(_accountId: string, taskId: string): Promise<void> {
      const state = tasks.get(taskId)
      if (state) state.paused = false
    },
    async cancel(_accountId: string, taskId: string): Promise<void> {
      const state = tasks.get(taskId)
      if (state) state.cancelled = true
      tasks.delete(taskId)
    },
    async retryFailed(_accountId: string, taskId: string): Promise<void> {
      // 简化：标记任务可继续，重新触发下载循环
      const state = tasks.get(taskId)
      if (!state) return
      void runFakeDownload(taskId)
    },
  }
}

/** Fake SyncManager：兼容旧版选中下载同步，并提供完整同步中心的确定性 fixture。 */
function createFakeSyncManager(
  sendEvent: (channel: string, ...args: unknown[]) => void,
  profileRepo?: SyncProfileRepository,
  runRepo?: SyncRunRepository,
): SyncApi {
  const profiles = new Map<string, SyncProfile>()
  const runs = new Map<string, SyncRunSnapshot>()
  const targetDirsByRun = new Map<string, string>()
  const candidateFilesByRun = new Map<string, PhotoMetadata[]>()
  const now = new Date().toISOString()
  return {
    async start(accountId: string): Promise<void> {
      sendEvent(IPC_CHANNELS.SYNC_PREVIEW, {
        accountId,
        newPhotos: 2,
        newVideos: 1,
        totalSize: 5_000_000,
      })
    },
    async confirm(accountId: string): Promise<string> {
      const taskId = randomUUID()
      sendEvent(IPC_CHANNELS.SYNC_PROGRESS, {
        accountId,
        phase: 'downloading',
        progress: 50,
        detail: 'syncing',
      })
      sendEvent(IPC_CHANNELS.SYNC_COMPLETE, {
        accountId,
        newFiles: 3,
        totalSize: 5_000_000,
        duration: 1.0,
        errors: 0,
      })
      return taskId
    },
    async profile(accountId: string): Promise<SyncProfile | null> {
      return profileRepo?.get(accountId) ?? profiles.get(accountId) ?? null
    },
    summary: async () => ({
      icloudCurrentItems: FAKE_PHOTOS.length,
      backedUpCurrentItems: 0,
      retainedRemoteDeletedItems: 0,
      pendingItems: 0,
      failedItems: 0,
      lastCheckedAt: null,
    }),
    async configureTarget(accountId: string, targetDir: string): Promise<SyncProfile> {
      const existing = profileRepo?.get(accountId) ?? profiles.get(accountId)
      const profile: SyncProfile = {
        accountId,
        targetDir,
        targetVolumeIdentity: 'fake-volume',
        syncFrequency: existing?.syncFrequency ?? 'manual',
        initialSyncCompleted: existing?.initialSyncCompleted ?? false,
        lastSuccessAt: existing?.lastSuccessAt ?? null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: new Date().toISOString(),
      }
      if (profileRepo) {
        profileRepo.upsert(accountId, profile)
      } else {
        profiles.set(accountId, profile)
      }
      return profile
    },
    async setFrequency(accountId: string, frequency: SyncFrequency): Promise<SyncProfile> {
      const profile = profileRepo?.get(accountId) ?? profiles.get(accountId)
      if (!profile) throw new Error('sync target is not configured')
      const updated = { ...profile, syncFrequency: frequency, updatedAt: new Date().toISOString() }
      if (profileRepo) {
        profileRepo.updateFrequency(accountId, frequency)
      } else {
        profiles.set(accountId, updated)
      }
      return updated
    },
    async getFrequency(accountId: string): Promise<SyncFrequency> {
      return (profileRepo?.get(accountId) ?? profiles.get(accountId))?.syncFrequency ?? 'manual'
    },
    async prepare(accountId: string, mode = 'initial'): Promise<SyncPreparation> {
      const profile = profileRepo?.get(accountId) ?? profiles.get(accountId)
      if (!profile) throw new Error('sync target is not configured')
      const runId = randomUUID()
      const candidatePhotosList = selectFakeCandidates(profile.targetDir, mode)
      const candidateFiles = candidatePhotosList.length
      const candidatePhotos = candidatePhotosList.filter(photo => photo.fileType === 'photo').length
      const candidateVideos = candidatePhotosList.filter(photo => photo.fileType === 'video').length
      const estimatedBytes = candidatePhotosList.reduce((total, photo) => total + photo.fileSize, 0)
      const snapshot: SyncRunSnapshot = {
        id: runId,
        accountId,
        mode,
        status: 'awaiting_confirmation',
        scannedFiles: FAKE_PHOTOS.length,
        candidateFiles,
        completedFiles: 0,
        failedFiles: 0,
        estimatedBytes,
        downloadedBytes: 0,
        speed: 0,
        eta: 0,
      }
      runs.set(runId, snapshot)
      candidateFilesByRun.set(runId, candidatePhotosList)
      targetDirsByRun.set(runId, profile.targetDir)
      runRepo?.create({
        id: runId,
        accountId,
        mode,
        status: 'awaiting_confirmation',
        targetDir: profile.targetDir,
        targetVolumeIdentity: profile.targetVolumeIdentity,
        scannedFiles: FAKE_PHOTOS.length,
        candidateFiles,
        candidatePhotos,
        candidateVideos,
        estimatedBytes,
      })
      sendEvent(IPC_CHANNELS.SYNC_PROGRESS, { accountId, runId, phase: 'scanning', progress: 1, detail: 'scanned' })
      return {
        runId,
        mode,
        status: 'awaiting_confirmation',
        scannedFiles: FAKE_PHOTOS.length,
        candidateFiles,
        candidatePhotos,
        candidateVideos,
        estimatedBytes,
        targetFreeBytes: FAKE_STORAGE.free,
        reserveBytes: 2 * 1024 ** 3,
        overwriteExtraBytes: 0,
      }
    },
    async confirmRun(accountId: string, runId: string): Promise<SyncRunSnapshot> {
      const run = runs.get(runId) ?? snapshotFromRun(runRepo?.get(accountId, runId))
      if (!run || run.accountId !== accountId) throw new Error('sync run was not found')
      const syncing = { ...run, status: 'syncing' as const }
      runs.set(runId, syncing)
      runRepo?.updateStatus(accountId, runId, 'syncing')
      sendEvent(IPC_CHANNELS.SYNC_PROGRESS, { ...syncing, phase: 'downloading', progress: 0, detail: 'syncing' })
      const targetDir = runTargetDir(run.id, profileRepo, accountId)
      if (!targetDir) throw new Error('sync target is not configured')
      mkdirSync(targetDir, { recursive: true })
      // The candidate list is an in-memory optimization only. Rebuild it from
      // the persisted run mode after an application restart so a resumable run
      // never silently completes without transferring its remaining files.
      const candidates = candidateFilesByRun.get(runId) ?? selectFakeCandidates(targetDir, run.mode)
      for (const photo of candidates) {
        writeFileSync(join(targetDir, photo.filename), Buffer.from(`fake-original:${photo.remoteId}`))
      }
      const completed = { ...syncing, status: 'completed' as const, completedFiles: syncing.candidateFiles, downloadedBytes: syncing.estimatedBytes }
      runs.set(runId, completed)
      runRepo?.updateCounters(accountId, runId, { completedFiles: completed.completedFiles, downloadedBytes: completed.downloadedBytes })
      runRepo?.updateStatus(accountId, runId, 'completed', { finishedAt: new Date().toISOString() })
      sendEvent(IPC_CHANNELS.SYNC_COMPLETE, { accountId, runId, status: completed.status, newFiles: completed.completedFiles, totalSize: completed.downloadedBytes, duration: 0, errors: 0 })
      const profile = profileRepo?.get(accountId) ?? profiles.get(accountId)
      if (profile) {
        const completedAt = new Date().toISOString()
        if (profileRepo) profileRepo.markInitialSyncCompleted(accountId, completedAt)
        else profiles.set(accountId, { ...profile, initialSyncCompleted: true, lastSuccessAt: completedAt })
      }
      return completed
    },
    async pause(accountId: string, runId: string): Promise<SyncRunSnapshot> {
      return updateFakeRun(accountId, runId, 'paused')
    },
    async resume(accountId: string, runId: string): Promise<SyncRunSnapshot> {
      return updateFakeRun(accountId, runId, 'syncing')
    },
    async cancel(accountId: string, runId: string): Promise<SyncRunSnapshot> {
      return updateFakeRun(accountId, runId, 'cancelled')
    },
    async retryFailed(accountId: string, runId: string): Promise<SyncRunSnapshot> {
      return updateFakeRun(accountId, runId, 'completed')
    },
    async status(accountId: string, runId: string): Promise<SyncRunSnapshot | null> {
      const run = runs.get(runId) ?? snapshotFromRun(runRepo?.get(accountId, runId))
      return run?.accountId === accountId ? run : null
    },
  }

  function updateFakeRun(accountId: string, runId: string, status: SyncRunSnapshot['status']): SyncRunSnapshot {
    const run = runs.get(runId) ?? snapshotFromRun(runRepo?.get(accountId, runId))
    if (!run || run.accountId !== accountId) throw new Error('sync run was not found')
    const updated = { ...run, status }
    runs.set(runId, updated)
    runRepo?.updateStatus(accountId, runId, status, { userPaused: status === 'paused' })
    sendEvent(IPC_CHANNELS.SYNC_PROGRESS, { ...updated, phase: 'downloading', progress: updated.completedFiles / Math.max(updated.candidateFiles, 1), detail: status })
    return updated
  }

  function selectFakeCandidates(targetDir: string, mode: SyncMode): PhotoMetadata[] {
    if (mode === 'initial' || mode === 'overwrite') return [...FAKE_PHOTOS]
    return FAKE_PHOTOS.filter(photo => !existsSync(join(targetDir, photo.filename)))
  }

  function runTargetDir(runId: string, repo: SyncProfileRepository | undefined, accountId: string): string | undefined {
    return repo?.get(accountId)?.targetDir ?? targetDirsByRun.get(runId)
  }

  function snapshotFromRun(row: ReturnType<SyncRunRepository['get']> | undefined): SyncRunSnapshot | undefined {
    if (!row) return undefined
    return {
      id: row.id,
      accountId: row.accountId,
      mode: row.mode,
      status: row.status,
      ...(row.pauseReason ? { pauseReason: row.pauseReason as SyncRunSnapshot['pauseReason'] } : {}),
      scannedFiles: row.scannedFiles,
      candidateFiles: row.candidateFiles,
      completedFiles: row.completedFiles,
      failedFiles: row.failedFiles,
      estimatedBytes: row.estimatedBytes,
      downloadedBytes: row.downloadedBytes,
      speed: 0,
      eta: 0,
    }
  }
}

/** Fake DeleteManager：委派 FakeProvider.deletePhotos 并推送进度/结果事件。 */
function createFakeDeleteManager(
  fakeProvider: FakeProvider,
  sendEvent: (channel: string, ...args: unknown[]) => void,
): DeleteApi {
  return {
    async execute(_accountId: string, fileIds: string[]): Promise<DeleteResult> {
      sendEvent(IPC_CHANNELS.DELETE_PROGRESS, {
        total: fileIds.length,
        completed: 0,
        currentFile: fileIds[0] ?? '',
      })
      const result = await fakeProvider.deletePhotos(fileIds)
      const errors = fileIds
        .filter(id => fakeProvider && result.failed > 0 && id === fileIds[fileIds.length - 1])
        .map(id => ({ fileId: id, error: 'fake: delete failed' }))
      const deleteResult: DeleteResult = {
        total: fileIds.length,
        deleted: result.deleted,
        failed: result.failed,
        errors,
      }
      sendEvent(IPC_CHANNELS.DELETE_RESULT, deleteResult)
      return deleteResult
    },
  }
}

/** Fake Keychain：内存实现，避免依赖 safeStorage（测试环境可能不可用）。 */
class FakeKeychain implements Keychain {
  private readonly store = new Map<string, string>()
  saveToken(appleId: string, token: string): void { this.store.set(appleId, token) }
  loadToken(appleId: string): string | null { return this.store.get(appleId) ?? null }
  deleteToken(appleId: string): void { this.store.delete(appleId) }
}

/** 组合所有依赖并注册 IPC handlers；在 app ready 后调用一次。 */
async function bootstrap(window: BrowserWindow): Promise<void> {
  const logger = createLogger()

  // 数据库：fake 模式下使用测试隔离目录，避免污染用户数据。
  const dbPath = isFakeMode && process.env.ICLOUD_SYNC_FAKE_DB_DIR
    ? join(process.env.ICLOUD_SYNC_FAKE_DB_DIR, 'icloud-sync.db')
    : join(app.getPath('userData'), 'icloud-sync.db')
  const db = openDatabase(dbPath)
  runMigrations(db)

  // 仓库
  const accountRepo = new AccountRepository(db)
  const settingsRepo = new SettingsRepository(db)
  const globalSettingsRepo = new GlobalSettingsRepository(db)
  activeNetworkMode = networkModeFromValue(globalSettingsRepo.get('network_mode'))
  const downloadHistoryRepo = new DownloadHistoryRepository(db)
  const albumRepo = new AlbumRepository(db)
  const photoIndexRepo = new PhotoIndexRepository(db)
  const catalogRepo = new CatalogRepository(db)
  const encryptedSecretRepo = new EncryptedSecretRepository(db)
  const syncProfileRepo = new SyncProfileRepository(db)
  const syncRunRepo = new SyncRunRepository(db)
  const syncItemRepo = new SyncItemRepository(db)
  const backupSummaryService = new BackupSummaryService(syncItemRepo)
  const fakeLocalMediaFixture = isFakeMode && process.env.ICLOUD_SYNC_FAKE_LOCAL_MEDIA_FIXTURE === '1'
    ? { repo: photoIndexRepo, root: join(app.getPath('userData'), 'local-media-fixture'), seededAccounts: new Set<string>() }
    : undefined
  if (fakeLocalMediaFixture) mkdirSync(fakeLocalMediaFixture.root, { recursive: true })

  // 系统服务
  // fake 模式下放宽目录校验：测试设置的 downloadDir 可能尚不存在（如 /tmp/xxx），
  // 尝试自动创建；若父目录不可写（如根目录），mkdirSync 抛 EACCES，仍映射为下载失败。
  const systemService = isFakeMode
    ? new SystemService({
        canWrite: (path: string) => {
          try {
            accessSync(path, constants.W_OK)
          } catch {
            mkdirSync(path, { recursive: true })
          }
        },
      })
    : new SystemService()
  systemService.setWindow(window)

  // 系统通知：基于事件流触发；导航直接走 webContents.send 而非业务 channel。
  const notifier = new Notifier({
    createNotification: (opts) => new Notification(opts) as NotificationInstance,
    navigate: (route) => navigateRenderer(window, route),
  })

  // Provider + Keychain + AccountManager
  // 先创建 accountManager，因为 sendEvent 闭包需要引用它。
  let provider: ICloudProvider
  let keychain: Keychain
  let accountManager: AccountManager
  let auth: AuthApi
  // fakeProvider 在 fake 模式下持有引用，供业务模块复用同一实例（保持 2FA 状态）。
  const fakeProvider = isFakeMode ? createFakeProviderFromEnv() : null

  if (isFakeMode && fakeProvider) {
    provider = fakeProvider
    keychain = new FakeKeychain()
    auth = createFakeAuth(fakeProvider, keychain, logger)
    accountManager = new AccountManager({
      accountRepo,
      settingsRepo,
      downloadHistoryRepo,
      keychain,
      logger,
      auth,
    })
  } else {
    keychain = new SafeStorageKeychain(safeStorage, encryptedSecretRepo)
    if (app.isPackaged) {
      try {
        embeddedEngineSessionStore = new EmbeddedEngineSessionStore(
          safeStorage,
          encryptedSecretRepo,
          join(app.getPath('userData'), 'embedded-engine-runtime'),
        )
        await startEmbeddedEngineWithMode(activeNetworkMode, logger)
      } catch (error) {
        logger.error('embedded media engine resource unavailable', {
          message: error instanceof Error ? error.message : 'unknown error',
        })
      }
    }
    const providerFactory = new ProviderFactory({ logger, keychain })
    provider = app.isPackaged && embeddedEngineClient
      ? new EmbeddedEngineProvider(currentEmbeddedEngineClient, accountId => accountRepo.findById(accountId)?.appleId, { logger })
      : providerFactory.create(process.platform)
    auth = new AuthModule({ provider, keychain, logger })
    accountManager = new AccountManager({
      accountRepo,
      settingsRepo,
      downloadHistoryRepo,
      keychain,
      logger,
      auth,
    })
  }

  // 事件推送：校验 channel 后通过 webContents.send 发送，并派发到系统通知。
  const sendEvent = (channel: string, ...args: unknown[]): void => {
    if (!(MAIN_TO_RENDERER_CHANNELS as readonly string[]).includes(channel)) {
      logger.warn(`sendEvent: unknown event channel ${channel}`)
      return
    }
    const eventArgs = channel === IPC_CHANNELS.SYNC_PROGRESS
      ? normalizeSyncProgressArgs(args)
      : args
    if (!window.isDestroyed()) {
      window.webContents.send(channel, ...eventArgs)
    }
    routeToSystemNotifications(notifier, channel, eventArgs, () => {
      const active = accountManager.getCurrentAccount()
      return active?.appleId ?? null
    })
    updateTrayForEvent(channel, eventArgs)
    if (channel === IPC_CHANNELS.DOWNLOAD_COMPLETE || channel === IPC_CHANNELS.DOWNLOAD_ERROR) {
      const active = accountManager.getCurrentAccount()
      if (active) void syncScheduler?.onWorkSettled(active.id).catch(() => undefined)
    }
  }

  const previewCacheLimit = previewCacheLimitFromValue(globalSettingsRepo.get('preview_cache_max_mb'))
  const previewCache = new DiskPreviewCache(join(app.getPath('userData'), 'preview-cache'))
  void previewCache.setMaxBytes(previewCacheLimit * 1024 * 1024)
  const previewCacheApi = {
    async getLimitMB(): Promise<PreviewCacheLimitMB> {
      return previewCacheLimitFromValue(globalSettingsRepo.get('preview_cache_max_mb'))
    },
    async setLimitMB(value: PreviewCacheLimitMB): Promise<void> {
      await previewCache.setMaxBytes(value * 1024 * 1024)
      globalSettingsRepo.set('preview_cache_max_mb', String(value))
    },
    async clear(): Promise<void> {
      await previewCache.clear()
    },
  }

  // 业务模块
  let photoService: PhotoApi
  let downloadEngine: DownloadApi
  let directBackup: DirectBackupApi
  let syncManager: SyncApi
  let deleteManager: DeleteApi
  const fileWriter = new FileWriter({ logger })
  if (isFakeMode && fakeProvider) {
    photoService = process.env.ICLOUD_SYNC_FAKE_CATALOG_DUPLICATES === '1'
      ? createFakeCatalogPhotoService(fakeProvider, photoIndexRepo, albumRepo, catalogRepo, previewCache, sendEvent)
      : createFakePhotoService(fakeProvider, fakeLocalMediaFixture)
    downloadEngine = createFakeDownloadEngine(fakeProvider, sendEvent)
    syncManager = createFakeSyncManager(sendEvent, syncProfileRepo, syncRunRepo)
    deleteManager = createFakeDeleteManager(fakeProvider, sendEvent)
  } else {
    const catalog = new CloudCatalogCoordinator({
      provider,
      photoRepo: photoIndexRepo,
      catalogRepo,
      onProgress: (accountId, catalogSnapshot) => {
        sendEvent(IPC_CHANNELS.PHOTO_CATALOG_PROGRESS, { accountId, catalog: catalogSnapshot })
      },
      logger: {
        debug: (message, fields) => logger.debug(message, fields),
        info: (message, fields) => logger.info(message, fields),
        warn: (message, fields) => logger.warn(message, fields),
      },
    })
    const photos = new PhotoService({
      photoRepo: photoIndexRepo,
      albumRepo,
      provider,
      previewCache,
      coordinator: catalog,
    })
    const engine = new DownloadEngine({
      store: downloadHistoryRepo,
      photoSource: photoIndexRepo,
      accountSource: accountRepo,
      provider,
      systemService,
      logger,
      onProgress: (progress) => sendEvent(IPC_CHANNELS.DOWNLOAD_PROGRESS, progress),
      onComplete: (result) => sendEvent(IPC_CHANNELS.DOWNLOAD_COMPLETE, result),
      onError: (error) => sendEvent(IPC_CHANNELS.DOWNLOAD_ERROR, error),
    })
    photoService = {
      async list(accountId, options): Promise<PaginatedResult<PhotoMetadata>> {
        try {
          return await photos.getPhotoList(accountId, options)
        } catch (error) {
          logger.warn('cloud photo page failed to load', {
            module: 'photos', operation: 'load-cloud-page', outcome: 'failed',
            errorCode: error instanceof Error ? error.name : 'unknown',
          })
          throw error
        }
      },
      refresh: accountId => photos.refreshCatalog(accountId),
      summary: async (accountId) => photos.getSummary(accountId),
      albums: (accountId) => photos.getAlbums(accountId),
      thumbnail: async (accountId, photoId) => {
        const startedAt = Date.now()
        try {
          const dataUrl = await photos.getThumbnail(accountId, photoId)
          logger.debug('cloud thumbnail loaded', {
            module: 'photos', operation: 'thumbnail', outcome: 'succeeded', duration: Date.now() - startedAt,
          })
          return dataUrl
        } catch (error) {
          logger.warn('cloud thumbnail failed to load', {
            module: 'photos', operation: 'thumbnail', outcome: 'failed',
            errorCode: error instanceof EmbeddedEngineClientError ? error.code : error instanceof Error ? error.name : 'unknown',
            engineStatus: error instanceof EmbeddedEngineClientError ? error.status : undefined,
            duration: Date.now() - startedAt,
          })
          throw error
        }
      },
      detail: (accountId, photoId) => photos.getPhotoDetail(accountId, photoId),
    }
    downloadEngine = engine
    const sync = new SyncManager({
      photoSource: {
        listDownloadedRemoteIds: (accountId) => new Set(
          photoIndexRepo.list(accountId, { page: 1, pageSize: 10_000 }).items
            .filter((photo) => photo.downloaded)
            .map((photo) => photo.remoteId),
        ),
        upsert: (accountId, photo) => photoIndexRepo.upsert(accountId, photo),
      },
      settingsRepo,
      downloadEngine: engine,
      provider,
      sendEvent,
      profileRepo: syncProfileRepo,
      runRepo: syncRunRepo,
      itemRepo: syncItemRepo,
      systemService,
      accountRepo,
      fileWriter,
      catalogCoordinator: catalog,
    })
    syncManager = {
      start: async (accountId) => { await sync.start(accountId) },
      confirm: async (accountId) => {
        const result = await sync.confirm(accountId)
        return typeof result === 'string' ? result : result.id
      },
      profile: (accountId) => sync.profile(accountId),
      summary: (accountId) => backupSummaryService.summary(accountId),
      configureTarget: async (accountId, targetDir) => {
        const profile = await sync.configureTarget(accountId, targetDir)
        syncScheduler?.setFrequency(profile)
        return profile
      },
      setFrequency: async (accountId, frequency) => {
        const profile = await sync.setFrequency(accountId, frequency)
        syncScheduler?.setFrequency(profile)
        return profile
      },
      getFrequency: (accountId) => Promise.resolve(sync.getFrequency(accountId)),
      prepare: (accountId, mode) => sync.prepare(accountId, mode),
      confirmRun: (accountId, runId) => sync.confirmRunForAccount(accountId, runId),
      pause: (accountId, runId) => sync.pause(accountId, runId),
      resume: (accountId, runId) => sync.resume(accountId, runId),
      cancel: (accountId, runId) => sync.cancel(accountId, runId),
      retryFailed: (accountId, runId) => sync.retryFailed(accountId, runId),
      status: (accountId, runId) => sync.status(accountId, runId),
      recover: async (accountId) => {
        const resumed = await sync.recover(accountId)
        const profile = syncProfileRepo.get(accountId)
        if (profile) syncScheduler?.schedule(profile)
        return resumed
      },
      runScheduled: (accountId) => sync.runScheduled(accountId),
    }
    deleteManager = new DeleteManager({
      photoSource: photoIndexRepo,
      provider: {
        deletePhotos: (photoIds) => deletePhotosIndividually(provider, photoIds),
        getStorageInfo: (accountId) => provider.getStorageInfo(accountId),
      },
      sendEvent,
    })
  }

  const localMedia: LocalMediaApi = new LocalMediaManager({
    photos: fakeLocalMediaFixture ? createFakeLocalMediaPhotoSource(fakeLocalMediaFixture) : photoIndexRepo,
    files: fakeLocalMediaFixture ? createFakeLocalMediaFileGateway() : createLocalMediaFileGateway(),
    downloads: downloadEngine,
    cloudDelete: deleteManager,
    getCloudDeleteCapability: (accountId) => provider.getCloudDeleteCapability(accountId),
    getDownloadTarget: (accountId) => {
      const settings = settingsRepo.get(accountId)
      if (!settings?.downloadDir) return null
      return {
        targetDir: settings.downloadDir,
        directoryStructure: settings.directoryStructure,
      }
    },
    now: () => new Date().toISOString(),
    onProgress: (progress) => sendEvent(IPC_CHANNELS.LOCAL_MEDIA_PROGRESS, progress),
    onComplete: (result) => sendEvent(IPC_CHANNELS.LOCAL_MEDIA_COMPLETE, result),
  })

  // Timers are process-owned and only schedule accounts with an explicit cadence.
  syncScheduler = new SyncScheduler({
    syncManager: {
      runScheduled: async (accountId) => {
        if (syncManager.runScheduled) await syncManager.runScheduled(accountId)
      },
    },
  })
  for (const account of accountRepo.list()) {
    const profile = syncProfileRepo.get(account.id)
    if (profile && profile.syncFrequency !== 'manual') {
      syncScheduler.schedule(profile)
    }
  }

  const macDirectBackupManager = new DirectBackupManager({
    platform: process.platform,
    agent: new IcloudPdBackupAgent(),
    systemService,
    logger,
  })
  directBackupManager = macDirectBackupManager
  directBackup = {
    async start(accountId, appleId, executablePath, targetDir) {
      await macDirectBackupManager.start({
        accountId,
        appleId,
        executablePath,
        targetDir,
      })
      return await macDirectBackupManager.status(accountId)
    },
    stop: (accountId) => macDirectBackupManager.stop(accountId),
    status: (accountId) => macDirectBackupManager.status(accountId),
  }

  // 托盘：close 隐藏窗口驻留托盘，点击恢复聚焦，退出明确停止应用。
  const tray = new Tray(createTrayImage())
  tray.setToolTip('iCloud Sync')
  trayManager = new TrayManager({
    tray: tray as unknown as TrayLike,
    window: window as unknown as TrayWindowLike,
    pauseTask: (taskId) => {
      const account = accountManager.getCurrentAccount()
      if (!account) return
      void downloadEngine.pause(account.id, taskId).then(() => {
        if (trayState.task?.taskId === taskId) {
          trayState = { ...trayState, task: { ...trayState.task, status: 'paused' } }
          trayManager?.update(trayState)
        }
      }).catch(() => logger.warn('tray pause download failed', { taskId }))
    },
    resumeTask: (taskId) => {
      const account = accountManager.getCurrentAccount()
      if (!account) return
      void downloadEngine.resume(account.id, taskId).then(() => {
        if (trayState.task?.taskId === taskId) {
          trayState = { ...trayState, task: { ...trayState.task, status: 'running' } }
          trayManager?.update(trayState)
        }
      }).catch(() => logger.warn('tray resume download failed', { taskId }))
    },
    navigate: (route) => navigateRenderer(window, route),
    quitApp: () => app.quit(),
  })
  trayManager.attachCloseBehavior()
  trayManager.attachTrayClick()
  const activeAccount = accountManager.getCurrentAccount()
  trayState = {
    task: null,
    account: activeAccount
      ? { appleId: activeAccount.appleId, displayName: activeAccount.displayName }
      : null,
  }
  trayManager.update(trayState)

  let lastBrowserAuthorizationFailure: EmbeddedAuthorizationFailure | undefined
  const deps: HandlerDeps = {
    auth,
    accountManager,
    photoService,
    downloadEngine,
    directBackup,
    syncManager,
    deleteManager,
    localMedia,
    systemService,
    settingsRepo,
    downloadHistoryRepo,
    albumRepo,
    provider,
    previewCache: previewCacheApi,
    globalSettings: globalSettingsRepo,
    applyNetworkMode: async (networkMode) => restartEmbeddedEngineForNetworkMode(networkMode, logger),
    engine: embeddedEngineClient ? {
      async authorize(): Promise<void> {
        const { authorizationUrl } = await (await currentEmbeddedEngineClient()).authorize()
        try {
          await shell.openExternal(authorizationUrl)
          logger.info('browser authorization page opened', {
            module: 'embedded-engine', operation: 'browser-authorization', outcome: 'opened',
          })
        } catch (error) {
          logger.warn('browser authorization page failed to open', {
            module: 'embedded-engine', operation: 'browser-authorization', outcome: 'failed',
            errorCode: error instanceof Error ? error.name : 'unknown',
          })
          throw new Error('Unable to open the local authorization page', { cause: error })
        }
      },
      async completeAuthorization(): Promise<AuthResult> {
        const status = await (await currentEmbeddedEngineClient()).authorizationStatus()
        if (!status.authenticated || !status.appleId || !status.displayName) {
          if (status.lastFailure && status.lastFailure !== lastBrowserAuthorizationFailure) {
            lastBrowserAuthorizationFailure = status.lastFailure
            logger.warn('browser authorization failed', {
              module: 'embedded-engine', operation: 'browser-authorization', outcome: 'failed', errorCode: status.lastFailure,
            })
          }
          return {
            status: 'not_authenticated',
            error: status.lastFailure
              ? { code: `auth:${status.lastFailure}`, message: browserAuthorizationFailureMessage(status.lastFailure) }
              : { code: 'auth:pending_browser', message: 'complete authorization in the browser first' },
          }
        }
        lastBrowserAuthorizationFailure = undefined
        await archiveEmbeddedEngineSession(logger)
        const result = accountManager.addAuthorizedAccount({ accountId: status.appleId, appleId: status.appleId, displayName: status.displayName })
        if ((result.status === 'created' || result.status === 'exists') && result.account) {
          await downloadEngine.recover(result.account.id)
          await syncManager.recover?.(result.account.id)
          const profile = syncProfileRepo.get(result.account.id)
          if (profile) syncScheduler?.schedule(profile)
        }
        return result.account ? { status: 'authenticated', userInfo: { accountId: result.account.id, appleId: result.account.appleId, displayName: result.account.displayName } } : { status: 'not_authenticated', error: result.error }
      },
      async restoreSession(): Promise<AuthResult> {
        return await restoreEmbeddedSession({
          client: await currentEmbeddedEngineClient(),
          addAuthorizedAccount: userInfo => accountManager.addAuthorizedAccount(userInfo),
          recover: async accountId => {
            await downloadEngine.recover(accountId)
            await syncManager.recover?.(accountId)
            const profile = syncProfileRepo.get(accountId)
            if (profile) syncScheduler?.schedule(profile)
          },
          clearArchive: () => clearEmbeddedEngineSession(logger),
          warn: errorCode => logger.warn('embedded engine session restore failed', {
            module: 'embedded-engine', operation: 'session-restore', outcome: 'failed', errorCode,
          }),
        })
      },
      async clearSession(): Promise<void> {
        await (await currentEmbeddedEngineClient()).logout()
        await clearEmbeddedEngineSession(logger)
      },
    } : undefined,
    sendEvent,
  }

  registerHandlers(deps)
}

function browserAuthorizationFailureMessage(failure: EmbeddedAuthorizationFailure): string {
  const messages: Record<EmbeddedAuthorizationFailure, string> = {
    authorization_failed: 'Apple 暂未接受本次授权请求，请稍后重试。',
    credentials_rejected: 'Apple 未接受本次登录。请确认 Apple ID、密码及账户安全状态后重试。',
    icloud_not_activated: '此 Apple ID 尚未启用所需的 iCloud 服务。',
    legacy_two_step: '此账户使用旧版两步验证，暂不受支持。',
    network_unavailable: '无法连接 Apple 服务。请检查网络、VPN 或代理设置后重试。',
    region_mismatch: '所选 iCloud 服务区域与此账户不一致。请切换账号地区后重试。',
    service_unavailable: 'Apple iCloud 服务暂时不可用，请稍后重试。',
  }
  return messages[failure]
}

function previewCacheLimitFromValue(value: string | undefined): PreviewCacheLimitMB {
  const parsed = Number(value)
  return PREVIEW_CACHE_LIMITS_MB.some((limit) => limit === parsed)
    ? parsed as PreviewCacheLimitMB
    : DEFAULT_PREVIEW_CACHE_MAX_MB
}

function normalizeSyncProgressArgs(args: readonly unknown[]): unknown[] {
  const payload = args[0]
  if (!isRecord(payload)) return [...args]
  if (typeof payload.phase === 'string' && typeof payload.progress === 'number' && typeof payload.detail === 'string') {
    return [...args]
  }
  if (typeof payload.status !== 'string' || typeof payload.id !== 'string') return [...args]
  const estimated = typeof payload.estimatedBytes === 'number' ? payload.estimatedBytes : 0
  const downloaded = typeof payload.downloadedBytes === 'number' ? payload.downloadedBytes : 0
  return [{
    phase: 'downloading',
    progress: estimated > 0 ? Math.min(1, downloaded / estimated) : 0,
    detail: payload.status,
    runId: payload.id,
    accountId: typeof payload.accountId === 'string' ? payload.accountId : undefined,
    snapshot: payload,
  }]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

const isPrimaryInstance = configureSingleInstance({
  requestSingleInstanceLock: () => app.requestSingleInstanceLock(),
  on: (_event, listener) => app.on('second-instance', listener),
  quit: () => app.quit(),
}, focusExistingWindow)

if (isPrimaryInstance) {
  app.whenReady().then(async () => {
    await startApplication({
      createWindow,
      bootstrap,
      loadRenderer,
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length > 0) return
  const window = createWindow()
  void loadRenderer(window)
})

app.on('before-quit', (event) => {
  trayManager?.prepareToQuit()
  directBackupManager?.stopAll()
  syncScheduler?.stop()
  if (isFlushingLogs) return
  event.preventDefault()
  isFlushingLogs = true
  void stopEmbeddedEngine()
    .finally(() => fileLogger?.flush())
    .finally(() => app.quit())
})
