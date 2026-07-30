import type {
  AuthResult,
  PhotoMetadata,
  Album,
  StorageInfo,
  PhotoListOptions,
} from '@shared/ipc-types'
import type { ICloudProvider } from './icloud-provider'

/**
 * Windows 及降级实现：通过 iCloud Web API 通信。
 * 真实 HTTP 实现待后续任务完成；当前仅提供可构造的骨架，
 * 使工厂在 native 不可用或非 darwin 平台时能够返回实例。
 */
export class WebProvider implements ICloudProvider {
  async authenticate(_appleId: string, _password: string): Promise<AuthResult> {
    throw new Error('WebProvider.authenticate: not implemented')
  }

  async verify2FA(_code: string): Promise<AuthResult> {
    throw new Error('WebProvider.verify2FA: not implemented')
  }

  async getPhotoList(
    _accountId: string,
    _options: PhotoListOptions,
  ): Promise<PhotoMetadata[]> {
    throw new Error('WebProvider.getPhotoList: not implemented')
  }

  async getAlbumList(_accountId: string): Promise<Album[]> {
    throw new Error('WebProvider.getAlbumList: not implemented')
  }

  async getThumbnail(_photoId: string): Promise<Buffer> {
    throw new Error('WebProvider.getThumbnail: not implemented')
  }

  async downloadOriginal(_photoId: string): Promise<NodeJS.ReadableStream> {
    throw new Error('WebProvider.downloadOriginal: not implemented')
  }

  async deletePhotos(
    _photoIds: string[],
  ): Promise<{ deleted: number; failed: number }> {
    throw new Error('WebProvider.deletePhotos: not implemented')
  }

  async getStorageInfo(_accountId: string): Promise<StorageInfo> {
    throw new Error('WebProvider.getStorageInfo: not implemented')
  }

  async getSessionStatus(): Promise<{ valid: boolean; expiresSoon: boolean }> {
    throw new Error('WebProvider.getSessionStatus: not implemented')
  }

  async refreshSession(): Promise<AuthResult> {
    throw new Error('WebProvider.refreshSession: not implemented')
  }
}
