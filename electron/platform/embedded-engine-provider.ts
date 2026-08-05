import type { Album, AuthResult, CloudDeleteCapability, PhotoListOptions, PhotoMetadata, StorageInfo } from '@shared/ipc-types'
import type { CatalogCapabilities, CatalogPageRequest, CatalogScope, ICloudProvider, RemoteCursorPage, RemotePhotoPage } from './icloud-provider'
import type { CloudFilters, EmbeddedEngineClient } from '@electron/modules/engine/engine-types'
import type { Logger } from '@electron/utils/logger'
import { hashLogIdentifier } from '@electron/utils/logger'

export interface EmbeddedEngineProviderOptions {
  logger?: Logger
  now?: () => number
}

export class EmbeddedEngineProvider implements ICloudProvider {
  private readonly logger?: Logger
  private readonly now: () => number

  constructor(
    private readonly getClient: () => Promise<EmbeddedEngineClient>,
    private readonly appleIdForAccount: (accountId: string) => string | undefined,
    options: EmbeddedEngineProviderOptions = {},
  ) {
    this.logger = options.logger
    this.now = options.now ?? Date.now
  }

  async authenticate(): Promise<AuthResult> {
    return { status: 'not_authenticated', error: { code: 'auth:browser_required', message: 'complete authorization in the browser' } }
  }
  async verify2FA(): Promise<AuthResult> { return this.authenticate() }
  async getPhotoList(_accountId: string, options: PhotoListOptions): Promise<PhotoMetadata[]> {
    return (await this.getPhotoPage(_accountId, options)).items
  }
  async getPhotoPage(_accountId: string, options: PhotoListOptions): Promise<RemotePhotoPage> {
    const page = await (await this.getClient()).listMedia({
      cursor: String((options.page - 1) * options.pageSize),
      limit: options.pageSize,
      filters: toCloudFilters(options),
    })
    return {
      items: page.items.map(item => toPhotoMetadata(item, options.albumId)),
      hasMore: Boolean(page.nextCursor),
    }
  }
  async getCursorPage(_accountId: string, cursor: string | undefined, limit: number): Promise<RemoteCursorPage> {
    const page = await (await this.getClient()).listMedia({ cursor, limit, filters: {} })
    return {
      items: page.items.map(item => toPhotoMetadata(item)),
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    }
  }
  async getCatalogCount(accountId: string, scope: CatalogScope): Promise<number> {
    return await this.runCatalog(accountId, scope, 'catalog-count', async () => {
      return await (await this.catalogClient(accountId, scope)).countMedia(filtersForScope(scope))
    }, count => ({ itemCount: count }))
  }
  async getCatalogPage(accountId: string, request: CatalogPageRequest): Promise<RemoteCursorPage> {
    return await this.runCatalog(accountId, request.scope, 'catalog-page', async () => {
      const page = await (await this.catalogClient(accountId, request.scope)).listMedia({
        cursor: request.cursor,
        limit: request.limit,
        filters: { ...request.filters, ...filtersForScope(request.scope) },
      })
      return {
        items: page.items.map(item => toPhotoMetadata(item, request.scope.type === 'album' ? request.scope.id : undefined)),
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      }
    }, page => ({ itemCount: page.items.length, hasNextPage: Boolean(page.nextCursor) }))
  }
  async getCatalogCapabilities(accountId: string, scope: CatalogScope): Promise<CatalogCapabilities> {
    try {
      return await this.runCatalog(accountId, scope, 'catalog-capability-probe', async () => {
        const client = await this.catalogClient(accountId, scope)
        const count = await client.countMedia(filtersForScope(scope))
        if (count < 2) return unavailableCatalogCapabilities()
        const ranks = [...new Set([0, Math.floor((count - 1) / 2), count - 1])]
        const samples = await Promise.all(ranks.map(async cursor => {
          const page = await client.listMedia({ cursor: String(cursor), limit: 1, filters: filtersForScope(scope) })
          return page.items[0]?.createdAt
        }))
        const direction = monotonicDirection(samples)
        return {
          nativeDateRange: false,
          rankedDateSeek: direction !== 'unknown',
          direction,
        }
      }, capabilities => ({
        nativeDateRange: capabilities.nativeDateRange,
        rankedDateSeek: capabilities.rankedDateSeek,
        direction: capabilities.direction,
      }))
    } catch {
      return unavailableCatalogCapabilities()
    }
  }
  async getAlbumList(): Promise<Album[]> { return (await (await this.getClient()).listAlbums()).map(item => ({ id: item.id, remoteId: item.id, name: item.name, photoCount: item.mediaCount, source: 'user' })) }
  async getThumbnail(photoId: string): Promise<Buffer> { return (await this.getClient()).thumbnail(photoId, 256) }
  async downloadOriginal(photoId: string): Promise<NodeJS.ReadableStream> { return (await this.getClient()).original(photoId) }
  async deletePhotos(): Promise<{ deleted: number; failed: number }> { throw new Error('deleting cloud media is not supported') }
  async getCloudDeleteCapability(_accountId: string): Promise<CloudDeleteCapability> {
    return {
      canDeleteCloud: false,
      reason: '嵌入式 iCloud 引擎未验证云端删除接口，云端删除已禁用',
    }
  }
  async getStorageInfo(): Promise<StorageInfo> { return { total: 0, used: 0, photos: 0, videos: 0, other: 0, free: 0 } }
  async getSessionStatus(): Promise<{ valid: boolean; expiresSoon: boolean }> { return { valid: (await (await this.getClient()).authorizationStatus()).authenticated, expiresSoon: false } }
  async refreshSession(): Promise<AuthResult> { return this.authenticate() }

  private async catalogClient(accountId: string, scope: CatalogScope): Promise<EmbeddedEngineClient> {
    assertCatalogScope(scope)
    const appleId = this.appleIdForAccount(accountId)
    if (!appleId) throw new Error('catalog account unavailable')
    const startedAt = this.now()
    const client = await this.getClient()
    const status = await client.authorizationStatus()
    if (!status.authenticated || status.appleId !== appleId) {
      this.logger?.warn('embedded catalog session validation failed', {
        module: 'embedded-provider', operation: 'catalog-session', scopeType: scope.type,
        accountHash: hashLogIdentifier(accountId), outcome: 'failed',
        durationMs: this.now() - startedAt, errorCode: 'catalog_account_mismatch',
      })
      throw new Error('catalog account mismatch')
    }
    this.logger?.debug('embedded catalog session validated', {
      module: 'embedded-provider', operation: 'catalog-session', scopeType: scope.type,
      accountHash: hashLogIdentifier(accountId), outcome: 'success', durationMs: this.now() - startedAt,
    })
    return client
  }

  private async runCatalog<T>(
    accountId: string,
    scope: CatalogScope,
    operation: string,
    action: () => Promise<T>,
    summarize: (value: T) => Record<string, unknown>,
  ): Promise<T> {
    const startedAt = this.now()
    try {
      const value = await action()
      this.logger?.info('embedded catalog operation completed', {
        module: 'embedded-provider', operation, scopeType: scope.type,
        accountHash: hashLogIdentifier(accountId), outcome: 'success',
        durationMs: this.now() - startedAt, ...summarize(value),
      })
      return value
    } catch (error) {
      this.logger?.warn('embedded catalog operation failed', {
        module: 'embedded-provider', operation, scopeType: scope.type,
        accountHash: hashLogIdentifier(accountId), outcome: 'failed',
        durationMs: this.now() - startedAt, errorCode: safeErrorCode(error),
      })
      throw error
    }
  }
}

function filtersForScope(scope: CatalogScope): CloudFilters {
  return scope.type === 'album' ? { albumId: scope.id } : {}
}

function assertCatalogScope(scope: CatalogScope): void {
  if (scope.type === 'album' && !scope.id) throw new Error('catalog album scope requires id')
}

function unavailableCatalogCapabilities(): CatalogCapabilities {
  return { nativeDateRange: false, rankedDateSeek: false, direction: 'unknown' }
}

function monotonicDirection(samples: Array<string | undefined>): CatalogCapabilities['direction'] {
  let direction: 'ascending' | 'descending' | undefined
  let previous: number | undefined
  for (const sample of samples) {
    const timestamp = sample ? Date.parse(sample) : Number.NaN
    if (Number.isNaN(timestamp)) return 'unknown'
    if (previous !== undefined && timestamp !== previous) {
      const currentDirection = timestamp > previous ? 'ascending' : 'descending'
      if (direction && direction !== currentDirection) return 'unknown'
      direction = currentDirection
    }
    previous = timestamp
  }
  return direction ?? 'unknown'
}

function toPhotoMetadata(item: { id: string; filename: string; mediaType: 'photo' | 'video'; fileSize: number; createdAt: string }, albumId?: string): PhotoMetadata {
  return {
    id: item.id,
    remoteId: item.id,
    filename: item.filename,
    fileType: item.mediaType,
    mimeType: item.mediaType === 'video' ? 'video/quicktime' : 'image/jpeg',
    fileSize: item.fileSize,
    width: 0,
    height: 0,
    takenAt: item.createdAt,
    ...(albumId ? { albumId } : {}),
    downloaded: false,
  }
}

function toCloudFilters(options: PhotoListOptions): CloudFilters {
  const range = dateRangeFor(options)
  return {
    ...(options.albumId ? { albumId: options.albumId } : {}),
    ...(options.type && options.type !== 'all' ? { mediaType: options.type } : {}),
    ...(range.createdAfter ? { createdAfter: range.createdAfter } : {}),
    ...(range.createdBefore ? { createdBefore: range.createdBefore } : {}),
  }
}

function safeErrorCode(error: unknown): string {
  const value = error instanceof Error && error.name ? error.name : 'catalog_request_failed'
  return /^[a-z0-9:_-]{1,64}$/i.test(value) ? value : 'catalog_request_failed'
}

function dateRangeFor(options: PhotoListOptions): Pick<CloudFilters, 'createdAfter' | 'createdBefore'> {
  if (options.dateFrom || options.dateTo) {
    return {
      ...(options.dateFrom ? { createdAfter: utcBoundary(options.dateFrom, 'start') } : {}),
      ...(options.dateTo ? { createdBefore: utcBoundary(options.dateTo, 'end') } : {}),
    }
  }
  if (options.year === undefined) return {}
  if (!Number.isInteger(options.year) || options.year < 1970 || options.year > 9999) throw new Error('invalid photo filter year')
  if (options.month === undefined) {
    return {
      createdAfter: new Date(Date.UTC(options.year, 0, 1)).toISOString(),
      createdBefore: new Date(Date.UTC(options.year, 11, 31, 23, 59, 59, 999)).toISOString(),
    }
  }
  if (!Number.isInteger(options.month) || options.month < 1 || options.month > 12) throw new Error('invalid photo filter month')
  return {
    createdAfter: new Date(Date.UTC(options.year, options.month - 1, 1)).toISOString(),
    createdBefore: new Date(Date.UTC(options.year, options.month, 0, 23, 59, 59, 999)).toISOString(),
  }
}

function utcBoundary(value: string, boundary: 'start' | 'end'): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const suffix = boundary === 'start' ? 'T00:00:00.000Z' : 'T23:59:59.999Z'
    const timestamp = new Date(`${value}${suffix}`)
    if (!Number.isNaN(timestamp.getTime())) return timestamp.toISOString()
  }
  const timestamp = new Date(value)
  if (Number.isNaN(timestamp.getTime())) throw new Error('invalid photo filter date')
  return timestamp.toISOString()
}
