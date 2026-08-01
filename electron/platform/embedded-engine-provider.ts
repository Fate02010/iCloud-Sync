import { Readable } from 'node:stream'
import type { Album, AuthResult, PhotoListOptions, PhotoMetadata, StorageInfo } from '@shared/ipc-types'
import type { ICloudProvider, RemotePhotoPage } from './icloud-provider'
import type { EmbeddedEngineClient } from '@electron/modules/engine/engine-types'

export class EmbeddedEngineProvider implements ICloudProvider {
  constructor(private readonly client: Promise<EmbeddedEngineClient>) {}

  async authenticate(): Promise<AuthResult> {
    return { status: 'not_authenticated', error: { code: 'auth:browser_required', message: 'complete authorization in the browser' } }
  }
  async verify2FA(): Promise<AuthResult> { return this.authenticate() }
  async getPhotoList(_accountId: string, options: PhotoListOptions): Promise<PhotoMetadata[]> {
    return (await this.getPhotoPage(_accountId, options)).items
  }
  async getPhotoPage(_accountId: string, options: PhotoListOptions): Promise<RemotePhotoPage> {
    const page = await (await this.client).listMedia({ cursor: String((options.page - 1) * options.pageSize), limit: options.pageSize, filters: { albumId: options.albumId, mediaType: options.type === 'all' ? undefined : options.type } })
    return {
      items: page.items.map(item => ({ id: item.id, remoteId: item.id, filename: item.filename, fileType: item.mediaType, mimeType: item.mediaType === 'video' ? 'video/quicktime' : 'image/jpeg', fileSize: 0, width: 0, height: 0, takenAt: item.createdAt, albumId: options.albumId, downloaded: false })),
      hasMore: Boolean(page.nextCursor),
    }
  }
  async getAlbumList(): Promise<Album[]> { return (await (await this.client).listAlbums()).map(item => ({ id: item.id, remoteId: item.id, name: item.name, photoCount: item.mediaCount, source: 'user' })) }
  async getThumbnail(photoId: string): Promise<Buffer> { return (await this.client).thumbnail(photoId, 512) }
  async downloadOriginal(photoId: string): Promise<NodeJS.ReadableStream> { return Readable.from(await (await this.client).original(photoId)) }
  async deletePhotos(): Promise<{ deleted: number; failed: number }> { throw new Error('deleting cloud media is not supported') }
  async getStorageInfo(): Promise<StorageInfo> { return { total: 0, used: 0, photos: 0, videos: 0, other: 0, free: 0 } }
  async getSessionStatus(): Promise<{ valid: boolean; expiresSoon: boolean }> { return { valid: (await (await this.client).authorizationStatus()).authenticated, expiresSoon: false } }
  async refreshSession(): Promise<AuthResult> { return this.authenticate() }
}
