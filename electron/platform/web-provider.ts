import type {
  AuthResult,
  PhotoMetadata,
  Album,
  CloudDeleteCapability,
  StorageInfo,
  PhotoListOptions,
} from '@shared/ipc-types'
import type { ICloudProvider } from './icloud-provider'
import type { Keychain } from '../utils/keychain'
import type { Logger } from '../utils/logger'
import { HttpClient, WebClientError } from './web-client'
import {
  mapAssetListResponse,
  mapAlbumListResponse,
  mapStorageResponse,
  mapAccountLoginResponse,
  mapErrorResponse,
  type RawAssetListResponse,
  type RawAlbumListResponse,
  type RawStorageResponse,
  type RawAccountLoginResponse,
} from './web-record-mapper'

/**
 * 以下端点来自内部设计文档 §12.2，未对照 Apple 官方文档验证。
 * 真实 Apple iCloud Web API 的端点、请求体与响应体结构均未验证。
 * 详见 docs/provider-validation/web-provider-evidence.md。
 */
const SIGNIN_URL = 'https://idmsa.apple.com/appleauth/auth/signin'
const VERIFY_2FA_URL =
  'https://idmsa.apple.com/appleauth/auth/verify/trusteddevice/securitycode'
const ACCOUNT_LOGIN_URL = 'https://setup.icloud.com/setup/ws/1/accountLogin'
const STORAGE_INFO_URL = 'https://setup.icloud.com/setup/ws/1/storageUsageInfo'

/** 发往 signIn 的请求体（假设结构，未验证）。 */
interface SignInRequestBody {
  a: string
  accountName: string
  password: string
  rememberMe: boolean
  trustTokens: string[]
}

/** signIn 响应体（假设结构，未验证）。 */
interface SignInResponseBody {
  authType?: string
}

export interface WebProviderOptions {
  /** 自定义 HttpClient，主要供测试注入。 */
  client?: HttpClient
  /** 凭证持久化接口；未注入时 session 仅存于内存，重启后丢失。 */
  keychain?: Keychain
  /** Web API 操作的安全摘要日志。 */
  logger?: Logger
}

/**
 * Windows 及降级实现：通过 iCloud Web API 通信。
 *
 * 安全约束：
 * - TLS 验证始终开启（HttpClient 不提供关闭入口）。
 * - session token 仅通过 Keychain 持久化，从不落盘明文或写入日志。
 * - 密码只传入 HttpClient 请求体，不缓存、不持久化。
 *
 * 验证状态：所有 Apple 端点与 CPLAsset/CPLAlbum 字段结构来自内部设计文档，
 * 未对照真实 Apple API 验证。详见 docs/provider-validation/web-provider-evidence.md。
 */
export class WebProvider implements ICloudProvider {
  private readonly client: HttpClient
  private readonly keychain?: Keychain
  private currentAppleId: string | null = null
  private ckdatabasewsUrl: string | null = null

  constructor(options: WebProviderOptions = {}) {
    this.client = options.client ?? new HttpClient({ logger: options.logger })
    this.keychain = options.keychain
  }

  async authenticate(appleId: string, password: string): Promise<AuthResult> {
    this.currentAppleId = appleId
    this.loadPersistedSession(appleId)
    const requestBody: SignInRequestBody = {
      a: appleId,
      accountName: appleId,
      password,
      rememberMe: true,
      trustTokens: [],
    }
    try {
      const res = await this.client.postJson<SignInResponseBody>(
        SIGNIN_URL,
        requestBody,
        { operation: 'sign-in' },
      )
      if (res.authType === 'hsa2') {
        return { status: 'waiting_2fa' }
      }
      return await this.finishLogin()
    } catch (err) {
      return this.toAuthError(err)
    }
  }

  async verify2FA(code: string): Promise<AuthResult> {
    try {
      await this.client.postJson(VERIFY_2FA_URL, {
        securityCode: { code },
      }, { operation: 'verify-2fa' })
      return await this.finishLogin()
    } catch (err) {
      return this.toAuthError(err)
    }
  }

  async getPhotoList(
    _accountId: string,
    options: PhotoListOptions,
  ): Promise<PhotoMetadata[]> {
    const url = this.requireCkDatabaseUrl() + '/records/query'
    const body = {
      query: { recordType: 'CPLAsset' },
      resultsLimit: options.pageSize,
    }
    const raw = await this.client.postJson<RawAssetListResponse>(url, body, {
      operation: 'photo-list', accountId: _accountId,
    })
    return mapAssetListResponse(raw).items
  }

  async getAlbumList(_accountId: string): Promise<Album[]> {
    const url = this.requireCkDatabaseUrl() + '/records/query'
    const body = { query: { recordType: 'CPLAlbum' } }
    const raw = await this.client.postJson<RawAlbumListResponse>(url, body, {
      operation: 'album-list', accountId: _accountId,
    })
    return mapAlbumListResponse(raw)
  }

  async getThumbnail(photoId: string): Promise<Buffer> {
    const url = this.requireCkDatabaseUrl() + '/asset/thumb/' + encodeURIComponent(photoId)
    return this.client.getBuffer(url, { operation: 'thumbnail' })
  }

  async downloadOriginal(photoId: string): Promise<NodeJS.ReadableStream> {
    const url = this.requireCkDatabaseUrl() + '/asset/original/' + encodeURIComponent(photoId)
    return this.client.getStream(url, { operation: 'original-download' })
  }

  async deletePhotos(
    _photoIds: string[],
  ): Promise<{ deleted: number; failed: number }> {
    // T17 任务范围明确禁止执行删除；CloudKit records/modify 端点未验证。
    throw new Error(
      'WebProvider.deletePhotos: delete is out of T17 scope and unverified',
    )
  }

  async getCloudDeleteCapability(_accountId: string): Promise<CloudDeleteCapability> {
    return {
      canDeleteCloud: false,
      reason: 'Web iCloud 删除接口尚未验证，云端删除已禁用',
    }
  }

  async getStorageInfo(_accountId: string): Promise<StorageInfo> {
    const raw = await this.client.getJson<RawStorageResponse>(STORAGE_INFO_URL, {
      operation: 'storage-info', accountId: _accountId,
    })
    return mapStorageResponse(raw)
  }

  async getSessionStatus(): Promise<{ valid: boolean; expiresSoon: boolean }> {
    return { valid: this.client.hasSession, expiresSoon: false }
  }

  async refreshSession(): Promise<AuthResult> {
    if (!this.client.hasSession) {
      return {
        status: 'not_authenticated',
        error: { code: 'auth:token_expired', message: 'no active session' },
      }
    }
    try {
      return await this.finishLogin()
    } catch (err) {
      return this.toAuthError(err)
    }
  }

  /**
   * 完成 accountLogin 步骤：获取用户信息、CloudKit 数据库 URL，
   * 并将 session token（cookie 串）通过 Keychain 持久化。
   */
  private async finishLogin(): Promise<AuthResult> {
    const raw = await this.client.postJson<RawAccountLoginResponse>(
      ACCOUNT_LOGIN_URL,
      {},
      { operation: 'account-login' },
    )
    const mapped = mapAccountLoginResponse(raw)
    if (mapped.ckdatabasewsUrl) {
      this.ckdatabasewsUrl = mapped.ckdatabasewsUrl
    }
    this.persistSession()
    return {
      status: 'authenticated',
      userInfo: {
        accountId: mapped.accountId,
        appleId: mapped.appleId || this.currentAppleId || '',
        displayName: mapped.displayName || this.currentAppleId || '',
      },
    }
  }

  /** 从 Keychain 加载已持久化的 session token 到 HttpClient 内存。 */
  private loadPersistedSession(appleId: string): void {
    if (this.keychain) {
      const token = this.keychain.loadToken(appleId)
      if (token) {
        this.client.setSessionToken(token)
      }
    }
  }

  /** 将 HttpClient 当前 session token 通过 Keychain 持久化。 */
  private persistSession(): void {
    const token = this.client.getSessionToken()
    if (token && this.currentAppleId && this.keychain) {
      this.keychain.saveToken(this.currentAppleId, token)
    }
  }

  /** 返回 CloudKit 数据库 URL；未登录时抛错。 */
  private requireCkDatabaseUrl(): string {
    if (!this.ckdatabasewsUrl) {
      throw new Error('WebProvider: not authenticated (ckdatabasews URL missing)')
    }
    return this.ckdatabasewsUrl
  }

  /** 将 WebClientError 或未知错误转换为 AuthResult 错误形态。 */
  private toAuthError(err: unknown): AuthResult {
    if (err instanceof WebClientError) {
      const mapped = mapErrorResponse(err.body)
      return { status: 'not_authenticated', error: mapped }
    }
    const message = err instanceof Error ? err.message : 'unknown error'
    return {
      status: 'not_authenticated',
      error: { code: 'auth:server_unavailable', message },
    }
  }
}
