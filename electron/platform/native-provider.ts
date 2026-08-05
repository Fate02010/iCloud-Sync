import { createRequire } from 'node:module'
import type {
  AuthResult,
  PhotoMetadata,
  Album,
  CloudDeleteCapability,
  StorageInfo,
  PhotoListOptions,
} from '@shared/ipc-types'
import type { ICloudProvider } from './icloud-provider'
import type { Logger } from '../utils/logger'

/**
 * macOS 原生桥接实现：通过 Swift + napi-rs addon 调用 Photos Framework / CloudKit。
 *
 * 设计要点：
 * - addon 以 NativeAddon 接口注入；生产环境由 loadNativeAddon() 加载真实 .node 文件，
 *   测试环境注入 mock addon。ProviderFactory 在 addon 加载失败时降级到 WebProvider。
 * - 所有原生返回值由本类映射为 shared/ 中的类型，Swift 对象不泄露到业务层。
 * - Photos Framework 相关方法（照片列表、相册、缩略图、原图、删除）调用前检查授权状态，
 *   未授权抛 system:permission_denied（对应 §14 错误码体系）。
 * - 认证、session、存储查询属于 CloudKit / 系统层级，不检查 Photos 权限。
 */

/** Photos Framework 授权状态，对应 PHAuthorizationState。 */
export type NativePermissionStatus =
  | 'granted'
  | 'denied'
  | 'not_determined'
  | 'restricted'

/** Swift addon 返回的照片记录（PHAsset 映射），不含本地下载状态字段。 */
export interface NativePhotoRecord {
  id: string
  remoteId: string
  filename: string
  fileType: 'photo' | 'video'
  mimeType: string
  fileSize: number
  width: number
  height: number
  takenAt: string
  albumId?: string
}

/** Swift addon 返回的相册记录（PHAssetCollection 映射）。 */
export interface NativeAlbumRecord {
  id: string
  remoteId: string
  name: string
  photoCount: number
  source: 'user' | 'smart'
}

/** Swift addon 返回的存储信息（CloudKit container usage 映射），不含 free 字段。 */
export interface NativeStorageInfo {
  total: number
  used: number
  photos: number
  videos: number
  other: number
}

/** Swift addon 返回的认证结果。 */
export interface NativeAuthResult {
  status: 'authenticated' | 'waiting_2fa' | 'not_authenticated' | 'locked'
  accountId?: string
  appleId?: string
  displayName?: string
  remainingAttempts?: number
  unlockAt?: number
  errorCode?: string
  errorMessage?: string
}

/** Swift addon 返回的删除结果。 */
export interface NativeDeleteResult {
  deleted: number
  failed: number
}

/** Swift addon 返回的 session 状态。 */
export interface NativeSessionStatus {
  valid: boolean
  expiresSoon: boolean
}

/**
 * macOS 原生 addon 契约：Swift + napi-rs 桥接层。
 * 业务层只能通过 NativeProvider 间接调用，不直接接触此接口。
 */
export interface NativeAddon {
  getPhotosPermissionStatus(): NativePermissionStatus
  authenticate(appleId: string, password: string): NativeAuthResult
  verify2FA(code: string): NativeAuthResult
  getPhotos(accountId: string, options: PhotoListOptions): NativePhotoRecord[]
  getAlbums(accountId: string): NativeAlbumRecord[]
  getThumbnail(photoId: string): Buffer
  downloadOriginal(photoId: string): Buffer
  deletePhotos(photoIds: string[]): NativeDeleteResult
  getStorageInfo(accountId: string): NativeStorageInfo
  getSessionStatus(): NativeSessionStatus
  refreshSession(): NativeAuthResult
}

export interface NativeProviderOptions {
  logger?: Logger
}

/** NativeProvider 抛出的结构化错误，携带错误码供业务层判断。 */
export class NativeProviderError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'NativeProviderError'
  }
}

const PERMISSION_ERROR_CODE = 'system:permission_denied'

/**
 * macOS 实现：通过 Swift napi-rs addon 桥接 Photos Framework / CloudKit。
 *
 * 构造接受 unknown 类型以兼容 ProviderFactory 默认加载路径与测试注入；
 * addon 为空（null/undefined）时抛错，工厂降级到 WebProvider。
 */
export class NativeProvider implements ICloudProvider {
  private readonly addon: NativeAddon
  private readonly logger?: Logger

  constructor(addon: unknown, options: NativeProviderOptions = {}) {
    if (!addon) {
      throw new Error('NativeProvider: native addon not available')
    }
    this.addon = addon as NativeAddon
    this.logger = options.logger
  }

  async authenticate(appleId: string, password: string): Promise<AuthResult> {
    return this.run('sign-in', () => mapAuthResult(this.addon.authenticate(appleId, password)))
  }

  async verify2FA(code: string): Promise<AuthResult> {
    return this.run('verify-2fa', () => mapAuthResult(this.addon.verify2FA(code)))
  }

  async getPhotoList(
    accountId: string,
    options: PhotoListOptions,
  ): Promise<PhotoMetadata[]> {
    return this.run('photo-list', () => {
      this.requirePhotosPermission()
      return this.addon.getPhotos(accountId, options).map(mapPhotoRecord)
    }, { accountId })
  }

  async getAlbumList(accountId: string): Promise<Album[]> {
    return this.run('album-list', () => {
      this.requirePhotosPermission()
      return this.addon.getAlbums(accountId).map(mapAlbumRecord)
    }, { accountId })
  }

  async getThumbnail(photoId: string): Promise<Buffer> {
    return this.run('thumbnail', () => {
      this.requirePhotosPermission()
      return this.addon.getThumbnail(photoId)
    })
  }

  async downloadOriginal(photoId: string): Promise<NodeJS.ReadableStream> {
    void photoId
    throw new NativeProviderError(
      'download:use_direct_backup',
      'macOS original downloads must use the independent direct backup agent',
    )
  }

  async deletePhotos(
    photoIds: string[],
  ): Promise<{ deleted: number; failed: number }> {
    return this.run('delete', () => {
      this.requirePhotosPermission()
      return this.addon.deletePhotos(photoIds)
    }, { photoCount: photoIds.length })
  }

  async getCloudDeleteCapability(_accountId: string): Promise<CloudDeleteCapability> {
    const status = this.addon.getPhotosPermissionStatus()
    return status === 'granted'
      ? { canDeleteCloud: true }
      : {
          canDeleteCloud: false,
          reason: `Photos permission is not granted (status: ${status})`,
        }
  }

  async getStorageInfo(accountId: string): Promise<StorageInfo> {
    return this.run('storage-info', () => mapStorageInfo(this.addon.getStorageInfo(accountId)), { accountId })
  }

  async getSessionStatus(): Promise<{ valid: boolean; expiresSoon: boolean }> {
    return this.run('session-status', () => this.addon.getSessionStatus())
  }

  async refreshSession(): Promise<AuthResult> {
    return this.run('session-refresh', () => mapAuthResult(this.addon.refreshSession()))
  }

  /** Photos Framework 方法调用前检查授权；未授权抛 system:permission_denied。 */
  private requirePhotosPermission(): void {
    const status = this.addon.getPhotosPermissionStatus()
    if (status !== 'granted') {
      throw new NativeProviderError(
        PERMISSION_ERROR_CODE,
        `Photos permission not granted (status: ${status})`,
      )
    }
  }

  private async run<T>(
    operation: string,
    action: () => T,
    context: Record<string, unknown> = {},
  ): Promise<T> {
    try {
      const result = action()
      this.logger?.info('native provider operation completed', {
        module: 'native-provider', operation, ...context, outcome: 'success',
      })
      return result
    } catch (err) {
      this.logger?.warn('native provider operation failed', {
        module: 'native-provider', operation, ...context, outcome: 'failed',
        errorCode: err instanceof NativeProviderError ? err.code : 'native:failed',
      })
      throw err
    }
  }
}

/** 将 addon 照片记录映射为 shared PhotoMetadata，补齐本地状态默认值。 */
function mapPhotoRecord(record: NativePhotoRecord): PhotoMetadata {
  return {
    id: record.id,
    remoteId: record.remoteId,
    filename: record.filename,
    fileType: record.fileType,
    mimeType: record.mimeType,
    fileSize: record.fileSize,
    width: record.width,
    height: record.height,
    takenAt: record.takenAt,
    albumId: record.albumId,
    downloaded: false,
    localPath: undefined,
  }
}

/** 将 addon 相册记录映射为 shared Album。 */
function mapAlbumRecord(record: NativeAlbumRecord): Album {
  return {
    id: record.id,
    remoteId: record.remoteId,
    name: record.name,
    photoCount: record.photoCount,
    source: record.source,
  }
}

/** 将 addon 存储信息映射为 shared StorageInfo，计算 free 字段并钳制为非负。 */
function mapStorageInfo(info: NativeStorageInfo): StorageInfo {
  return {
    total: info.total,
    used: info.used,
    photos: info.photos,
    videos: info.videos,
    other: info.other,
    free: Math.max(0, info.total - info.used),
  }
}

/** 将 addon 认证结果映射为 shared AuthResult。 */
function mapAuthResult(result: NativeAuthResult): AuthResult {
  if (result.status === 'authenticated') {
    return {
      status: 'authenticated',
      userInfo: {
        accountId: result.accountId ?? '',
        appleId: result.appleId ?? '',
        displayName: result.displayName ?? '',
      },
    }
  }
  if (result.status === 'waiting_2fa') {
    return { status: 'waiting_2fa' }
  }
  if (result.status === 'locked') {
    return {
      status: 'locked',
      unlockAt: result.unlockAt,
    }
  }
  return {
    status: 'not_authenticated',
    error: {
      code: result.errorCode ?? 'auth:server_unavailable',
      message: result.errorMessage ?? 'unknown native auth error',
    },
  }
}

/**
 * 加载真实 native addon（.node 文件）。
 *
 * 当前环境未编译 native/ 模块，此函数抛错；
 * ProviderFactory 捕获后降级到 WebProvider。
 * 生产环境构建时会打包对应平台的 .node 文件。
 */
export function loadNativeAddon(): NativeAddon {
  try {
    const moduleRequire = createRequire(import.meta.url)
    const mod: unknown = moduleRequire('../../native/index.darwin-universal.node')
    return mod as NativeAddon
  } catch {
    throw new Error('NativeProvider: native addon not available')
  }
}
