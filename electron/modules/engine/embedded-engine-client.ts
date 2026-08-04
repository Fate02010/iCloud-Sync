import type { CloudAlbum, CloudFilters, CloudMedia, CloudMediaPage, EmbeddedAuthorizationFailure, EmbeddedAuthorizationStatus, EmbeddedEngineClient } from './engine-types'

type FetchLike = typeof fetch

const THUMBNAIL_REQUEST_TIMEOUT_MS = 25_000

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
    const response = await this.request(`${this.baseUrl}/authorize`, {
      method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
    })
    if (!response.ok) throw new EmbeddedEngineClientError(`engine request failed: ${response.status}`)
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
    const response = await this.request(`${this.baseUrl}/auth/logout`, {
      method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${this.token}` },
    })
    if (!response.ok) throw new EmbeddedEngineClientError(`engine request failed: ${response.status}`)
  }

  async listMedia(input: { cursor?: string; limit: number; filters: CloudFilters }): Promise<CloudMediaPage> {
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 200) throw new EmbeddedEngineClientError('invalid media limit')
    return assertMediaPage(await this.json('/media', { method: 'POST', body: JSON.stringify(input) }))
  }

  async listAlbums(): Promise<CloudAlbum[]> {
    return assertAlbums(await this.json('/albums'))
  }

  async thumbnail(mediaId: string, size: 256 | 512): Promise<Buffer> {
    if (!mediaId || (size !== 256 && size !== 512)) throw new EmbeddedEngineClientError('invalid thumbnail request', 'thumbnail_invalid_request')
    return await this.thumbnailRequest(`/thumbnail/${encodeURIComponent(mediaId)}?size=${size}`)
  }

  async original(mediaId: string): Promise<Buffer> {
    if (!mediaId) throw new EmbeddedEngineClientError('invalid original request')
    const response = await this.request(`${this.baseUrl}/download/${encodeURIComponent(mediaId)}`, {
      redirect: 'error', headers: { Authorization: `Bearer ${this.token}` },
    })
    if (!response.ok) throw new EmbeddedEngineClientError(`engine request failed: ${response.status}`)
    return Buffer.from(await response.arrayBuffer())
  }

  private async json(path: string, init: RequestInit = {}): Promise<unknown> {
    const response = await this.request(`${this.baseUrl}${path}`, {
      ...init, redirect: 'error', headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json', ...init.headers },
    })
    if (!response.ok) throw new EmbeddedEngineClientError(`engine request failed: ${response.status}`)
    const data: unknown = await response.json()
    rejectSecretKeys(data)
    return data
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
  if (!isRecord(value) || !Array.isArray(value.items) || (value.nextCursor !== undefined && typeof value.nextCursor !== 'string')) {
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
    || (value.mediaType !== 'photo' && value.mediaType !== 'video')) throw new EmbeddedEngineClientError('malformed media item')
  return { id: value.id, filename: value.filename, mediaType: value.mediaType, createdAt: value.createdAt }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function rejectSecretKeys(value: unknown): void {
  if (!value || typeof value !== 'object') return
  for (const [key, nested] of Object.entries(value)) {
    if (/(password|cookie|token|authorization)/i.test(key)) throw new EmbeddedEngineClientError('engine response contained a secret')
    rejectSecretKeys(nested)
  }
}
