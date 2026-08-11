/**
 * E2E 测试用的 FakeProvider 数据与环境变量编码。
 *
 * 设计要点：
 * - 数据只供测试断言使用；主进程 main.ts 在 fake 模式下内置相同结构的默认数据。
 * - 行为开关（authMode / twoFAMode / 错误注入）通过环境变量传递，避免主进程导入测试文件。
 * - 不包含任何真实凭证、token 或 cookie；appleId 使用 .invalid 顶级域，符合 RFC 6761。
 * - launchFakeApp 为所有 E2E spec 提供共享的 Electron 启动入口，确保隔离与一致性。
 */

import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Album, PhotoMetadata, StorageInfo } from '@shared/ipc-types'
import type {
  FakeAuthMode,
  FakeTwoFAMode,
} from '@electron/platform/fake-provider'

/** Fake 模式环境变量前缀；主进程通过这些键读取行为开关。 */
export const FAKE_ENV = {
  ENABLED: 'ICLOUD_SYNC_FAKE_PROVIDER',
  AUTH_MODE: 'ICLOUD_SYNC_FAKE_AUTH_MODE',
  TWOFA_MODE: 'ICLOUD_SYNC_FAKE_2FA_MODE',
  NETWORK_ERROR: 'ICLOUD_SYNC_FAKE_NETWORK_ERROR',
  DOWNLOAD_ERROR: 'ICLOUD_SYNC_FAKE_DOWNLOAD_ERROR',
  DELETE_FAILURE_IDS: 'ICLOUD_SYNC_FAKE_DELETE_FAILURE_IDS',
  TOKEN_EXPIRED: 'ICLOUD_SYNC_FAKE_TOKEN_EXPIRED',
  RECOVERED_TASK: 'ICLOUD_SYNC_FAKE_RECOVERED_TASK',
  DB_DIR: 'ICLOUD_SYNC_FAKE_DB_DIR',
  LOCAL_MEDIA_FIXTURE: 'ICLOUD_SYNC_FAKE_LOCAL_MEDIA_FIXTURE',
  CATALOG_DUPLICATES: 'ICLOUD_SYNC_FAKE_CATALOG_DUPLICATES',
} as const

/** 默认测试 Apple ID；使用 .invalid 顶级域，不会触发真实网络请求。 */
export const TEST_APPLE_ID = 'tester@example.invalid'
/** 默认测试密码；仅作为 login 参数透传，不被记录或持久化。 */
export const TEST_PASSWORD = 'test-password-not-real'
/** 默认 2FA 验证码；FakeProvider 不校验具体值，只在 twoFAMode=success 时通过。 */
export const TEST_2FA_CODE = '123456'

/** Fake 同步测试使用的确定性目标卷标识和目标目录构造器。 */
export const FAKE_TARGET_VOLUME_IDENTITY = 'fake-volume'

export function fakeSyncTargetDir(dbDir: string): string {
  return join(dbDir, 'sync-target')
}

/** 第二个测试账号，用于账户切换与数据隔离验证。 */
export const TEST_APPLE_ID_2 = 'second@example.invalid'

/** 默认照片列表；main.ts 的 fake 模式内置相同数据。 */
export const FAKE_PHOTOS: PhotoMetadata[] = [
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

/** 默认相册列表。 */
export const FAKE_ALBUMS: Album[] = [
  {
    id: 'alb-001',
    remoteId: 'ralb-001',
    name: 'Recents',
    photoCount: FAKE_PHOTOS.length,
    source: 'smart',
  },
  {
    id: 'alb-002',
    remoteId: 'ralb-002',
    name: 'Favorites',
    photoCount: 2,
    source: 'user',
  },
]

/** 默认 iCloud 存储信息。 */
export const FAKE_STORAGE: StorageInfo = {
  total: 200 * 1024 * 1024 * 1024,
  used: 87 * 1024 * 1024 * 1024,
  photos: 42 * 1024 * 1024 * 1024,
  videos: 35 * 1024 * 1024 * 1024,
  other: 10 * 1024 * 1024 * 1024,
  free: 113 * 1024 * 1024 * 1024,
}

/** 期望删除失败的 photoId；FakeProvider.deletePhotos 会对这些 ID 返回 failed。 */
export const DELETE_FAILURE_IDS = ['ph-003']

/** 构造 fake 模式环境变量映射；测试在 _electron.launch 的 env 中传入。 */
export interface FakeEnvOptions {
  authMode?: FakeAuthMode
  twoFAMode?: FakeTwoFAMode
  injectNetworkError?: boolean
  injectDownloadError?: boolean
  deleteFailureIds?: string[]
  tokenExpired?: boolean
  recoveredTask?: boolean
  /** 为本地媒体库 E2E 创建隔离的可用/缺失受管理记录。 */
  localMediaFixture?: boolean
  /** 在两个远端分页的边界注入一次重复 remoteId。 */
  catalogDuplicates?: boolean
  dbDir?: string
}

export function buildFakeEnv(options: FakeEnvOptions = {}): Record<string, string> {
  const env: Record<string, string> = {
    [FAKE_ENV.ENABLED]: '1',
    [FAKE_ENV.AUTH_MODE]: options.authMode ?? 'immediate',
    [FAKE_ENV.TWOFA_MODE]: options.twoFAMode ?? 'success',
  }
  if (options.injectNetworkError) {
    env[FAKE_ENV.NETWORK_ERROR] = '1'
  }
  if (options.injectDownloadError) {
    env[FAKE_ENV.DOWNLOAD_ERROR] = '1'
  }
  if (options.deleteFailureIds && options.deleteFailureIds.length > 0) {
    env[FAKE_ENV.DELETE_FAILURE_IDS] = options.deleteFailureIds.join(',')
  }
  if (options.tokenExpired) {
    env[FAKE_ENV.TOKEN_EXPIRED] = '1'
  }
  if (options.recoveredTask) {
    env[FAKE_ENV.RECOVERED_TASK] = '1'
  }
  if (options.localMediaFixture) {
    env[FAKE_ENV.LOCAL_MEDIA_FIXTURE] = '1'
  }
  if (options.catalogDuplicates) {
    env[FAKE_ENV.CATALOG_DUPLICATES] = '1'
  }
  if (options.dbDir) {
    env[FAKE_ENV.DB_DIR] = options.dbDir
  }
  return env
}

// ============================================================================
// Electron 启动与 UI 交互辅助
// ============================================================================

/** 为单个测试创建独立的临时 DB 目录，避免测试间数据干扰。 */
function createTempDbDir(): string {
  const dir = join(
    tmpdir(),
    `icloud-sync-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  )
  mkdirSync(dir, { recursive: true })
  return dir
}

/** launchFakeApp 返回的句柄；cleanup 必须在测试结束后调用以释放资源。 */
export interface FakeAppHandle {
  app: ElectronApplication
  page: Page
  /** 关闭 Electron 应用并清理临时 DB 目录。 */
  cleanup: () => Promise<void>
  /** 本次启动使用的临时 DB 目录路径。 */
  dbDir: string
}

/**
 * 启动 fake 模式的 Electron 应用。
 *
 * - 每次调用创建独立的临时 DB 目录，确保测试间账号 / 设置 / 历史数据隔离。
 * - 若 options.dbDir 已指定，则复用该目录（用于跨重启持久化测试），且 cleanup 不删除它。
 * - 通过环境变量注入行为开关（authMode / 错误注入等），主进程读取后启用对应 fake 行为。
 * - 不使用真实凭证；appleId 使用 .invalid 域，不会触发真实网络请求。
 *
 * 使用前必须确保 `pnpm build:vite` 已执行（产物在 dist/ 与 dist-electron/）。
 */
export async function launchFakeApp(
  options: FakeEnvOptions = {},
): Promise<FakeAppHandle> {
  const dbDir = options.dbDir ?? createTempDbDir()
  const env = buildFakeEnv({ ...options, dbDir })

  // process.env 的类型为 Record<string, string | undefined>，需剔除 undefined
  // 以满足 electron.launch 对 env 的 Record<string, string> 类型要求。
  const processEnv: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) processEnv[k] = v
  }

  const app = await electron.launch({
    args: ['.'],
    cwd: process.cwd(),
    env: { ...processEnv, ...env },
    timeout: 30000,
  })

  const page = await app.firstWindow()
  // 等待渲染进程完成初始路由与 Pinia 安装
  await page.waitForLoadState('domcontentloaded')

  const cleanup = async (): Promise<void> => {
    try {
      // app.close() 会触发 BrowserWindow 的 close 事件；TrayManager.attachCloseBehavior
      // 在非 isQuitting 时 preventDefault 并 hide，导致 app 永远不退出、close 挂起。
      // 用 app.exit(0) 直接终止主进程，绕过 close 拦截。
      await app.evaluate(({ app }) => app.exit(0))
    } catch {
      await app.close().catch(() => {})
    }
    // 不在 cleanup 中删除 dbDir：某些测试需要跨会话复用同一 DB 目录
    // （如设置持久化测试）。临时目录位于 os.tmpdir()，由操作系统定期清理。
  }

  return { app, page, cleanup, dbDir }
}

/**
 * 通过 UI 完成登录流程（credentials 模式或 2FA 模式）。
 *
 * - immediate 模式：输入 appleId + password 后直接登录成功。
 * - 2FA 模式：输入 appleId + password 后进入 2FA 步骤，输入验证码后登录成功。
 * - 登录成功后等待照片库视图加载完成。
 */
export async function loginViaUI(
  page: Page,
  appleId: string = TEST_APPLE_ID,
  password: string = TEST_PASSWORD,
  twoFACode: string = TEST_2FA_CODE,
): Promise<void> {
  // 等待登录表单出现
  await page.waitForSelector('[data-testid="login-form"]', { timeout: 10000 })

  // 输入凭证
  await page.fill('[data-testid="apple-id"]', appleId)
  await page.fill('[data-testid="password"]', password)

  // 提交登录
  await page.click('button[type="submit"]')

  // 检查是否进入 2FA 步骤
  const twoFactorStep = await page.$('.step-two-factor')
  if (twoFactorStep) {
    // 等待 2FA 输入组件出现
    await page.waitForTimeout(200)
    // TwoFactorInput 是 6 位输入框；逐位输入
    const inputs = await page.$$('.step-two-factor input')
    for (let i = 0; i < twoFACode.length && i < inputs.length; i++) {
      await inputs[i].fill(twoFACode[i])
    }
    // 提交 2FA
    await page.click('button[type="submit"]')
  }

  // 等待路由跳转到照片库
  await page.waitForURL(/#\/$/, { timeout: 10000 })
}
