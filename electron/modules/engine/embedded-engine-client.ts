import type { CloudAlbum, CloudFilters, CloudMediaPage, EmbeddedEngineClient } from './engine-types'

type FetchLike = typeof fetch

export class EmbeddedEngineClientError extends Error {}

export class LoopbackEmbeddedEngineClient implements EmbeddedEngineClient {
  private readonly baseUrl: string

  constructor(port: number, private readonly token: string, private readonly request: FetchLike = fetch) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new EmbeddedEngineClientError('invalid engine port')
    this.baseUrl = `http://127.0.0.1:${port}`
  }

  async authorize(): Promise<{ authorizationUrl: string }> {
    return this.json('/authorize', { method: 'POST' })
  }

  async listMedia(input: { cursor?: string; limit: number; filters: CloudFilters }): Promise<CloudMediaPage> {
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100) throw new EmbeddedEngineClientError('invalid media limit')
    return this.json('/media', { method: 'POST', body: JSON.stringify(input) })
  }

  async listAlbums(): Promise<CloudAlbum[]> {
    return this.json('/albums')
  }

  async thumbnail(mediaId: string, size: 256 | 512): Promise<Buffer> {
    if (!mediaId || (size !== 256 && size !== 512)) throw new EmbeddedEngineClientError('invalid thumbnail request')
    const response = await this.request(`${this.baseUrl}/thumbnail/${encodeURIComponent(mediaId)}?size=${size}`, {
      redirect: 'error', headers: { Authorization: `Bearer ${this.token}` },
    })
    if (!response.ok) throw new EmbeddedEngineClientError(`engine request failed: ${response.status}`)
    return Buffer.from(await response.arrayBuffer())
  }

  private async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.request(`${this.baseUrl}${path}`, {
      ...init, redirect: 'error', headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json', ...init.headers },
    })
    if (!response.ok) throw new EmbeddedEngineClientError(`engine request failed: ${response.status}`)
    const data: unknown = await response.json()
    rejectSecretKeys(data)
    return data as T
  }
}

function rejectSecretKeys(value: unknown): void {
  if (!value || typeof value !== 'object') return
  for (const [key, nested] of Object.entries(value)) {
    if (/(password|cookie|token|authorization)/i.test(key)) throw new EmbeddedEngineClientError('engine response contained a secret')
    rejectSecretKeys(nested)
  }
}
