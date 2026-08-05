import type { Album, AuthResult, PhotoListOptions, PhotoMetadata, StorageInfo } from '@shared/ipc-types'
import type { CatalogCapabilities, CatalogPageRequest, CatalogScope, ICloudProvider, RemoteCursorPage, RemotePhotoPage } from './icloud-provider'
import type { CloudFilters, EmbeddedEngineClient } from '@electron/modules/engine/engine-types'

export class EmbeddedEngineProvider implements ICloudProvider {
  constructor(private readonly getClient: () => Promise<EmbeddedEngineClient>) {}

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
  async getCatalogCount(_accountId: string, scope: CatalogScope): Promise<number> {
    return (await this.getClient()).countMedia(filtersForScope(scope))
  }
  async getCatalogPage(_accountId: string, request: CatalogPageRequest): Promise<RemoteCursorPage> {
    const page = await (await this.getClient()).listMedia({
      cursor: request.cursor,
      limit: request.limit,
      filters: { ...filtersForScope(request.scope), ...request.filters },
    })
    return {
      items: page.items.map(item => toPhotoMetadata(item, request.scope.type === 'album' ? request.scope.id : undefined)),
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    }
  }
  async getCatalogCapabilities(accountId: string, scope: CatalogScope): Promise<CatalogCapabilities> {
    try {
      const count = await this.getCatalogCount(accountId, scope)
      if (count < 2) return unavailableCatalogCapabilities()
      const ranks = [...new Set([0, Math.floor((count - 1) / 2), count - 1])]
      const samples = await Promise.all(ranks.map(async cursor => {
        const page = await this.getCatalogPage(accountId, { scope, cursor: String(cursor), limit: 1 })
        return page.items[0]?.takenAt
      }))
      const direction = monotonicDirection(samples)
      return {
        nativeDateRange: false,
        rankedDateSeek: direction !== 'unknown',
        direction,
      }
    } catch {
      return unavailableCatalogCapabilities()
    }
  }
  async getAlbumList(): Promise<Album[]> { return (await (await this.getClient()).listAlbums()).map(item => ({ id: item.id, remoteId: item.id, name: item.name, photoCount: item.mediaCount, source: 'user' })) }
  async getThumbnail(photoId: string): Promise<Buffer> { return (await this.getClient()).thumbnail(photoId, 256) }
  async downloadOriginal(photoId: string): Promise<NodeJS.ReadableStream> { return (await this.getClient()).original(photoId) }
  async deletePhotos(): Promise<{ deleted: number; failed: number }> { throw new Error('deleting cloud media is not supported') }
  async getStorageInfo(): Promise<StorageInfo> { return { total: 0, used: 0, photos: 0, videos: 0, other: 0, free: 0 } }
  async getSessionStatus(): Promise<{ valid: boolean; expiresSoon: boolean }> { return { valid: (await (await this.getClient()).authorizationStatus()).authenticated, expiresSoon: false } }
  async refreshSession(): Promise<AuthResult> { return this.authenticate() }
}

function filtersForScope(scope: CatalogScope): CloudFilters {
  return scope.type === 'album' && scope.id ? { albumId: scope.id } : {}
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
