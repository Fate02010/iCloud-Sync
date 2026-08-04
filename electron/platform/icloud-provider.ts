import type { AuthResult, PhotoMetadata, Album, StorageInfo, PhotoListOptions } from '@shared/ipc-types'

export interface RemotePhotoPage {
  items: PhotoMetadata[]
  hasMore: boolean
}

export interface RemoteCursorPage {
  items: PhotoMetadata[]
  nextCursor?: string
}

export interface ICloudProvider {
  authenticate(appleId: string, password: string): Promise<AuthResult>
  verify2FA(code: string): Promise<AuthResult>
  getPhotoList(accountId: string, options: PhotoListOptions): Promise<PhotoMetadata[]>
  getPhotoPage?(accountId: string, options: PhotoListOptions): Promise<RemotePhotoPage>
  getCursorPage?(accountId: string, cursor: string | undefined, limit: number): Promise<RemoteCursorPage>
  getAlbumList(accountId: string): Promise<Album[]>
  getThumbnail(photoId: string): Promise<Buffer>
  downloadOriginal(photoId: string): Promise<NodeJS.ReadableStream>
  deletePhotos(photoIds: string[]): Promise<{ deleted: number; failed: number }>
  getStorageInfo(accountId: string): Promise<StorageInfo>
  getSessionStatus(): Promise<{ valid: boolean; expiresSoon: boolean }>
  refreshSession(): Promise<AuthResult>
}
