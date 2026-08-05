import type {
  AuthResult,
  Album,
  CloudDeleteCapability,
  PhotoListOptions,
  PhotoMetadata,
  StorageInfo,
} from '@shared/ipc-types'

export interface RemotePhotoPage {
  items: PhotoMetadata[]
  hasMore: boolean
}

export interface RemoteCursorPage {
  items: PhotoMetadata[]
  nextCursor?: string
}

export type CatalogScope =
  | { type: 'library' }
  | { type: 'album'; id: string }

export interface CatalogCapabilities {
  nativeDateRange: boolean
  rankedDateSeek: boolean
  direction: 'ascending' | 'descending' | 'unknown'
}

export interface CatalogPageRequest {
  scope: CatalogScope
  cursor?: string
  limit: number
  filters?: {
    mediaType?: 'photo' | 'video'
    createdAfter?: string
    createdBefore?: string
  }
}

export interface ICloudProvider {
  authenticate(appleId: string, password: string): Promise<AuthResult>
  verify2FA(code: string): Promise<AuthResult>
  getPhotoList(accountId: string, options: PhotoListOptions): Promise<PhotoMetadata[]>
  getPhotoPage?(accountId: string, options: PhotoListOptions): Promise<RemotePhotoPage>
  getCursorPage?(accountId: string, cursor: string | undefined, limit: number): Promise<RemoteCursorPage>
  getCatalogCapabilities?(accountId: string, scope: CatalogScope): Promise<CatalogCapabilities>
  getCatalogPage?(accountId: string, request: CatalogPageRequest): Promise<RemoteCursorPage>
  getCatalogCount?(accountId: string, scope: CatalogScope): Promise<number>
  getAlbumList(accountId: string): Promise<Album[]>
  getThumbnail(photoId: string): Promise<Buffer>
  downloadOriginal(photoId: string): Promise<NodeJS.ReadableStream>
  deletePhotos(photoIds: string[]): Promise<{ deleted: number; failed: number }>
  getCloudDeleteCapability(accountId: string): Promise<CloudDeleteCapability>
  getStorageInfo(accountId: string): Promise<StorageInfo>
  getSessionStatus(): Promise<{ valid: boolean; expiresSoon: boolean }>
  refreshSession(): Promise<AuthResult>
}
