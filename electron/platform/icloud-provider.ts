import type { AuthResult, PhotoMetadata, Album, StorageInfo, PhotoListOptions } from '@shared/ipc-types'

export interface ICloudProvider {
  authenticate(appleId: string, password: string): Promise<AuthResult>
  verify2FA(code: string): Promise<AuthResult>
  getPhotoList(accountId: string, options: PhotoListOptions): Promise<PhotoMetadata[]>
  getAlbumList(accountId: string): Promise<Album[]>
  getThumbnail(photoId: string): Promise<Buffer>
  downloadOriginal(photoId: string): Promise<NodeJS.ReadableStream>
  deletePhotos(photoIds: string[]): Promise<{ deleted: number; failed: number }>
  getStorageInfo(accountId: string): Promise<StorageInfo>
  getSessionStatus(): Promise<{ valid: boolean; expiresSoon: boolean }>
  refreshSession(): Promise<AuthResult>
}
