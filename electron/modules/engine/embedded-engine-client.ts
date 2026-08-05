import { Readable } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import type { CloudAlbum, CloudFilters, CloudMedia, CloudMediaPage, EmbeddedAuthorizationFailure, EmbeddedAuthorizationStatus, EmbeddedEngineClient } from './engine-types'

type FetchLike = typeof fetch

const THUMBNAIL_REQUEST_TIMEOUT_MS = 25_000

const SAFE_ENGINE_FAILURE_CODES = [
  'engine_network_unavailable',
  'engine_service_unavailable',
  'engine_throttled',
  'engine_media_unavailable',
  'engine_request_failed',
  'engine_session_unavailable',
  'engine_unavailable',
] as const

type EngineFailureCode = (typeof SAFE_ENGINE_FAILURE_CODES)[number]

const SAFE_THUMBNAIL_FAILURE_CODES = [
  'thumbnail_network_unavailable',
  'thumbnail_service_unavailable',
  'thumbnail_upstream_http_4xx',
  'thumbnail_upstream_http_5xx',
  'thumbnail_upstream_request_failed',
  'thumbnail_invalid',
  'thumbnail_unavailable',
  'thumbnail_busy',
  'thumbnail_session_unavailable',
  'thumbnail_too_large',
  'thumbnail_metadata_missing',
  'thumbnail_url_expired',
  'thumbnail_throttled',
] as const

type ThumbnailFailureCode = (typeof SAFE_THUMBNAIL_FAILURE_CODES)[number]

export class EmbeddedEngineClientError extends Error {
  constructor(message: string, readonly code = 'engine_request_failed', readonly status?: number) {
    super(message)
    this.name = 'EmbeddedEngineClientError'
  }
}

export class LoopbackEmbeddedEngineClient implements EmbeddedEngineClient {
  private readonly baseUrl: string

  constructor(port: number, private readonly token: string, private readonly request: FetchLike = fetch) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new EmbeddedEngineClientError('invalid engine port')
    this.baseUrl = `http://127.0.0.1:${port}`
  }

  async authorize(): Promise<{ authorizationUrl: string }> {
    const response = await this.safeRequest(`${this.baseUrl}/authorize`, {
      method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
    })
    return assertAuthorization(await response.json())
  }

  async authorizationStatus(): Promise<EmbeddedAuthorizationStatus> {
    const value = await this.json('/auth/status')
    if (!isRecord(value) || typeof value.authenticated !== 'boolean') throw new EmbeddedEngineClientError('malformed authorization status')
    if (!value.authenticated) return { authenticated: false, ...(value.lastFailure === undefined ? {} : { lastFailure: assertFailureCode(value.lastFailure) }) }
    if (typeof value.appleId !== 'string' || typeof value.displayName !== 'string') throw new EmbeddedEngineClientError('malformed authorization identity')
    return { authenticated: true, appleId: value.appleId, displayName: value.displayName }
  }

  async logout(): Promise<void> {
    await this.safeRequest(`${this.baseUrl}/auth/logout`, {
      method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${this.token}` },
    })
  }

  async listMedia(input: { cursor?: string; limit: number; filters: CloudFilters }): Promise<CloudMediaPage> {
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 200) throw new EmbeddedEngineClientError('invalid media limit')
    return assertMediaPage(await this.json('/media', { method: 'POST', body: JSON.stringify(input) }))
  }

  async countMedia(filters: CloudFilters): Promise<number> {
    const value = await this.json('/media/count', { method: 'POST', body: JSON.stringify({ filters }) })
    if (!isRecord(value) || Object.keys(value).length !== 1 || typeof value.count !== 'number' || !Number.isSafeInteger(value.count) || value.count < 0) {
      throw new EmbeddedEngineClientError('malformed media count')
    }
    return value.count
  }

  async listAlbums(): Promise<CloudAlbum[]> {
    return assertAlbums(await this.json('/albums'))
  }

  async thumbnail(mediaId: string, size: 256 | 512): Promise<Buffer> {
    if (!mediaId || (size !== 256 && size !== 512)) throw new EmbeddedEngineClientError('invalid thumbnail request', 'thumbnail_invalid_request')
    return await this.thumbnailRequest(`/thumbnail/${encodeURIComponent(mediaId)}?size=${size}`)
  }

  async original(mediaId: string): Promise<NodeJS.ReadableStream> {
    if (!mediaId) throw new EmbeddedEngineClientError('invalid original request')
    const response = await this.safeRequest(`${this.baseUrl}/download/${encodeURIComponent(mediaId)}`, {
      redirect: 'error', headers: { Authorization: `Bearer ${this.token}` },
    })
    if (!response.body) throw new EmbeddedEngineClientError('engine response had no body', 'engine_media_unavailable')
    return Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>)
  }

  private async json(path: string, init: RequestInit = {}): Promise<unknown> {
    const response = await this.safeRequest(`${this.baseUrl}${path}`, {
      ...init, redirect: 'error', headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json', ...init.headers },
    })
    const data: unknown = await response.json()
    rejectSecretKeys(data)
    return data
  }

  private async safeRequest(input: string, init: RequestInit): Promise<Response> {
    let response: Response
    try {
      response = await this.request(input, init)
    } catch {
      throw new EmbeddedEngineClientError('engine network unavailable', 'engine_network_unavailable')
    }
    if (response.ok) return response
    throw await errorFromResponse(response)
  }

  private async thumbnailRequest(path: string): Promise<Buffer> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), THUMBNAIL_REQUEST_TIMEOUT_MS)
    try {
      const response = await this.request(`${this.baseUrl}${path}`, {
        redirect: 'error', headers: { Authorization: `Bearer ${this.token}` }, signal: controller.signal,
      })
      if (!response.ok) {
        throw new EmbeddedEngineClientError('thumbnail request failed', await thumbnailFailureCode(response), response.status)
      }
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      if (controller.signal.aborted) throw new EmbeddedEngineClientError('thumbnail request timed out', 'thumbnail_timeout')
      if (error instanceof EmbeddedEngineClientError) throw error
      throw new EmbeddedEngineClientError('thumbnail request unavailable', 'thumbnail_unavailable')
    } finally {
      clearTimeout(timer)
    }
  }
}

async function thumbnailFailureCode(response: Response): Promise<ThumbnailFailureCode | 'thumbnail_request_failed'> {
  try {
    const value: unknown = await response.json()
    if (isRecord(value) && typeof value.error === 'string' && SAFE_THUMBNAIL_FAILURE_CODES.includes(value.error as ThumbnailFailureCode)) {
      return value.error as ThumbnailFailureCode
    }
  } catch {
    // The local endpoint may close before it can provide a structured error.
  }
  return 'thumbnail_request_failed'
}

function assertFailureCode(value: unknown): EmbeddedAuthorizationFailure {
  const codes = ['authorization_failed', 'credentials_rejected', 'icloud_not_activated', 'legacy_two_step', 'network_unavailable', 'region_mismatch', 'service_unavailable'] as const
  if (!codes.includes(value as EmbeddedAuthorizationFailure)) throw new EmbeddedEngineClientError('malformed authorization failure')
  return value as EmbeddedAuthorizationFailure
}

function assertAuthorization(value: unknown): { authorizationUrl: string } {
  if (!isRecord(value) || Object.keys(value).length !== 1 || typeof value.authorizationUrl !== 'string' || !isAuthorizationUrl(value.authorizationUrl)) {
    throw new EmbeddedEngineClientError('malformed authorization response')
  }
  return { authorizationUrl: value.authorizationUrl }
}

function isAuthorizationUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:'
      && url.hostname === '127.0.0.1'
      && url.pathname === '/authorization'
      && /^[A-Za-z0-9_-]{32,}$/.test(url.searchParams.get('flow') ?? '')
  } catch {
    return false
  }
}

function assertMediaPage(value: unknown): CloudMediaPage {
  if (!isRecord(value) || !hasOnlyKeys(value, ['items', 'nextCursor']) || !Array.isArray(value.items) || (value.nextCursor !== undefined && typeof value.nextCursor !== 'string')) {
    throw new EmbeddedEngineClientError('malformed media response')
  }
  return { items: value.items.map(assertMedia), ...(value.nextCursor ? { nextCursor: value.nextCursor } : {}) }
}

function assertAlbums(value: unknown): CloudAlbum[] {
  if (!Array.isArray(value)) throw new EmbeddedEngineClientError('malformed albums response')
  return value.map(item => {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.mediaCount !== 'number' || !Number.isInteger(item.mediaCount)) {
      throw new EmbeddedEngineClientError('malformed album response')
    }
    return { id: item.id, name: item.name, mediaCount: item.mediaCount }
  })
}

function assertMedia(value: unknown): CloudMedia {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.filename !== 'string' || typeof value.createdAt !== 'string'
    || (value.mediaType !== 'photo' && value.mediaType !== 'video')
    || (value.fileSize !== undefined && (typeof value.fileSize !== 'number' || !Number.isInteger(value.fileSize) || value.fileSize < 0))
    || !hasOnlyKeys(value, ['id', 'filename', 'mediaType', 'createdAt', 'fileSize'])) {
    throw new EmbeddedEngineClientError('malformed media item')
  }
  if (Number.isNaN(Date.parse(value.createdAt))) throw new EmbeddedEngineClientError('malformed media item')
  return {
    id: value.id,
    filename: value.filename,
    mediaType: value.mediaType,
    createdAt: value.createdAt,
    fileSize: value.fileSize ?? 0,
  }
}

async function errorFromResponse(response: Response): Promise<EmbeddedEngineClientError> {
  let code: EngineFailureCode | undefined
  try {
    const value: unknown = await response.clone().json()
    if (isRecord(value) && typeof value.error === 'string' && SAFE_ENGINE_FAILURE_CODES.includes(value.error as EngineFailureCode)) {
      code = value.error as EngineFailureCode
    }
  } catch {
    // Use only the status family when the local engine cannot return JSON.
  }
  if (!code) {
    if (response.status === 401 || response.status === 403) code = 'engine_session_unavailable'
    else if (response.status === 429) code = 'engine_throttled'
    else if (response.status >= 500) code = 'engine_service_unavailable'
    else code = 'engine_request_failed'
  }
  return new EmbeddedEngineClientError('engine request failed', code, response.status)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key))
}

function rejectSecretKeys(value: unknown): void {
  if (!value || typeof value !== 'object') return
  for (const [key, nested] of Object.entries(value)) {
    if (/(password|cookie|token|authorization|url)/i.test(key)) throw new EmbeddedEngineClientError('engine response contained a secret')
    rejectSecretKeys(nested)
  }
}
