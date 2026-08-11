import { Readable } from 'node:stream'
import type {
  AuthResult,
  PhotoMetadata,
  Album,
  CloudDeleteCapability,
  StorageInfo,
  PhotoListOptions,
} from '@shared/ipc-types'
import type { ICloudProvider, RemoteCursorPage } from './icloud-provider'

/**
 * 测试用 Provider：仅从注入的 fixture 读取数据，不接触真实 Apple endpoint、cookie 或凭证。
 * 支持注入认证场景、网络错误、下载错误和部分删除失败，用于业务模块单元测试。
 */
export type FakeAuthMode = '2fa' | 'immediate' | 'auth_fail'
export type FakeTwoFAMode = 'success' | 'invalid_code' | 'locked'

export interface FakeProviderOptions {
  /** 模拟 token 过期：authenticate 直接返回 token_expired 错误。 */
  tokenExpired?: boolean
  photos?: PhotoMetadata[]
  albums?: Album[]
  storageInfo?: StorageInfo
  authMode?: FakeAuthMode
  twoFAMode?: FakeTwoFAMode
  injectNetworkError?: boolean
  injectDownloadError?: boolean
  deleteFailureIds?: Set<string>
  thumbnailBuffer?: Buffer
  /** 2FA 最大尝试次数，默认 3。 */
  maxTwoFAAttempts?: number
  /** 锁定时长（毫秒），默认 5 分钟。 */
  lockoutDurationMs?: number
  /** 限制单个远端游标页，用于复现 provider 分页边界。 */
  cursorPageMaxSize?: number
  /** 仅延迟被 provider 页上限拆分的全量扫描页；默认不延迟。 */
  fullScanPageDelayMs?: number
}

const DEFAULT_LOCKOUT_MS = 5 * 60 * 1000
const DEFAULT_2FA_ATTEMPTS = 3

export class FakeProvider implements ICloudProvider {
  private readonly photos: readonly PhotoMetadata[]
  private readonly albums: readonly Album[]
  private readonly storageInfo: StorageInfo
  private readonly authMode: FakeAuthMode
  private readonly twoFAMode: FakeTwoFAMode
  private readonly injectNetworkError: boolean
  private readonly injectDownloadError: boolean
  private readonly deleteFailureIds: Set<string>
  private readonly thumbnailBuffer: Buffer
  private readonly maxTwoFAAttempts: number
  private readonly lockoutDurationMs: number
  private readonly tokenExpired: boolean
  private readonly cursorPageMaxSize: number | undefined
  private readonly fullScanPageDelayMs: number

  private authenticated = false
  private twoFAAttempts = 0
  private currentAppleId = ''

  constructor(options: FakeProviderOptions = {}) {
    this.photos = options.photos ?? []
    this.albums = options.albums ?? []
    this.storageInfo = options.storageInfo ?? {
      total: 0,
      used: 0,
      photos: 0,
      videos: 0,
      other: 0,
      free: 0,
    }
    this.authMode = options.authMode ?? '2fa'
    this.twoFAMode = options.twoFAMode ?? 'success'
    this.injectNetworkError = options.injectNetworkError ?? false
    this.injectDownloadError = options.injectDownloadError ?? false
    this.deleteFailureIds = options.deleteFailureIds ?? new Set()
    this.thumbnailBuffer = options.thumbnailBuffer ?? Buffer.from('fake-thumbnail')
    this.maxTwoFAAttempts = options.maxTwoFAAttempts ?? DEFAULT_2FA_ATTEMPTS
    this.lockoutDurationMs = options.lockoutDurationMs ?? DEFAULT_LOCKOUT_MS
    this.tokenExpired = options.tokenExpired ?? false
    this.cursorPageMaxSize = options.cursorPageMaxSize
    this.fullScanPageDelayMs = options.fullScanPageDelayMs ?? 0
  }

  async authenticate(appleId: string, _password: string): Promise<AuthResult> {
    this.currentAppleId = appleId
    if (this.tokenExpired) {
      return {
        status: 'not_authenticated',
        error: { code: 'auth:token_expired', message: 'session expired' },
      }
    }
    if (this.authMode === 'auth_fail') {
      return {
        status: 'not_authenticated',
        error: { code: 'AUTH_FAILED', message: 'fake: invalid credentials' },
      }
    }
    if (this.authMode === 'immediate') {
      this.authenticated = true
      return {
        status: 'authenticated',
        userInfo: {
          accountId: 'fake-account-id',
          appleId,
          displayName: 'Fake User',
        },
      }
    }
    return { status: 'waiting_2fa' }
  }

  async verify2FA(_code: string): Promise<AuthResult> {
    this.twoFAAttempts++
    if (this.twoFAMode === 'success') {
      this.authenticated = true
      return {
        status: 'authenticated',
        userInfo: {
          accountId: 'fake-account-id',
          appleId: this.currentAppleId,
          displayName: 'Fake User',
        },
      }
    }
    if (this.twoFAMode === 'invalid_code') {
      const remaining = Math.max(0, this.maxTwoFAAttempts - this.twoFAAttempts)
      return {
        status: 'waiting_2fa',
        remainingAttempts: remaining,
        error: { code: 'INVALID_2FA', message: 'fake: invalid verification code' },
      }
    }
    return {
      status: 'locked',
      unlockAt: Date.now() + this.lockoutDurationMs,
    }
  }

  async getPhotoList(
    _accountId: string,
    options: PhotoListOptions,
  ): Promise<PhotoMetadata[]> {
    this.assertNoNetworkError()
    return this.photos.filter(photo => matchesPhotoOptions(photo, options))
  }

  async getCursorPage(_accountId: string, cursor: string | undefined, limit: number): Promise<RemoteCursorPage> {
    this.assertNoNetworkError()
    const pageSize = this.cursorPageMaxSize === undefined ? limit : Math.min(limit, this.cursorPageMaxSize)
    if (limit > pageSize && this.fullScanPageDelayMs > 0) await delay(this.fullScanPageDelayMs)
    const offset = cursor ? Number.parseInt(cursor, 10) : 0
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1) {
      throw new Error('fake: invalid cursor page')
    }
    const items = this.photos.slice(offset, offset + pageSize)
    const nextOffset = offset + items.length
    return {
      items: [...items],
      ...(nextOffset < this.photos.length ? { nextCursor: String(nextOffset) } : {}),
    }
  }

  async getAlbumList(_accountId: string): Promise<Album[]> {
    this.assertNoNetworkError()
    return [...this.albums]
  }

  async getThumbnail(_photoId: string): Promise<Buffer> {
    this.assertNoNetworkError()
    return this.thumbnailBuffer
  }

  async downloadOriginal(_photoId: string): Promise<NodeJS.ReadableStream> {
    this.assertNoNetworkError()
    if (this.injectDownloadError) {
      throw new Error('fake: download error')
    }
    return Readable.from(Buffer.from('fake-original'))
  }

  async deletePhotos(
    photoIds: string[],
  ): Promise<{ deleted: number; failed: number }> {
    let deleted = 0
    let failed = 0
    for (const id of photoIds) {
      if (this.deleteFailureIds.has(id)) {
        failed++
      } else {
        deleted++
      }
    }
    return { deleted, failed }
  }

  async getCloudDeleteCapability(_accountId: string): Promise<CloudDeleteCapability> {
    return {
      canDeleteCloud: false,
      reason: 'Fake Provider 禁止自动化测试执行云端删除',
    }
  }

  async getStorageInfo(_accountId: string): Promise<StorageInfo> {
    this.assertNoNetworkError()
    return { ...this.storageInfo }
  }

  async getSessionStatus(): Promise<{ valid: boolean; expiresSoon: boolean }> {
    return { valid: this.authenticated, expiresSoon: false }
  }

  async refreshSession(): Promise<AuthResult> {
    if (!this.authenticated) {
      return {
        status: 'not_authenticated',
        error: { code: 'NO_SESSION', message: 'fake: no active session' },
      }
    }
    return { status: 'authenticated' }
  }

  private assertNoNetworkError(): void {
    if (this.injectNetworkError) {
      throw new Error('fake: network error')
    }
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function matchesPhotoOptions(photo: PhotoMetadata, options: PhotoListOptions): boolean {
  if (options.type && options.type !== 'all' && photo.fileType !== options.type) return false
  if (options.albumId && photo.albumId !== options.albumId) return false

  const takenAt = new Date(photo.takenAt)
  if (options.year !== undefined && takenAt.getUTCFullYear() !== options.year) return false
  if (options.month !== undefined && takenAt.getUTCMonth() + 1 !== options.month) return false

  const timestamp = takenAt.getTime()
  if (options.dateFrom && timestamp < Date.parse(options.dateFrom)) return false
  if (options.dateTo && timestamp > Date.parse(options.dateTo)) return false
  return true
}
