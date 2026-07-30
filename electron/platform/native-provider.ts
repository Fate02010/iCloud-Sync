import type {
  AuthResult,
  PhotoMetadata,
  Album,
  StorageInfo,
  PhotoListOptions,
} from '@shared/ipc-types'
import type { ICloudProvider } from './icloud-provider'

/**
 * macOS 实现：通过 Swift napi-rs addon 桥接 Photos Framework / CloudKit。
 * 当前 native addon 尚未实现，构造时若未注入 addon 将抛错，工厂会降级到 WebProvider。
 * 真实方法实现待 native addon 完成后补充。
 */
export class NativeProvider implements ICloudProvider {
  constructor(addon?: unknown) {
    if (addon === undefined) {
      throw new Error('NativeProvider: native addon not available')
    }
  }

  async authenticate(_appleId: string, _password: string): Promise<AuthResult> {
    throw new Error('NativeProvider.authenticate: not implemented')
  }

  async verify2FA(_code: string): Promise<AuthResult> {
    throw new Error('NativeProvider.verify2FA: not implemented')
  }

  async getPhotoList(
    _accountId: string,
    _options: PhotoListOptions,
  ): Promise<PhotoMetadata[]> {
    throw new Error('NativeProvider.getPhotoList: not implemented')
  }

  async getAlbumList(_accountId: string): Promise<Album[]> {
    throw new Error('NativeProvider.getAlbumList: not implemented')
  }

  async getThumbnail(_photoId: string): Promise<Buffer> {
    throw new Error('NativeProvider.getThumbnail: not implemented')
  }

  async downloadOriginal(_photoId: string): Promise<NodeJS.ReadableStream> {
    throw new Error('NativeProvider.downloadOriginal: not implemented')
  }

  async deletePhotos(
    _photoIds: string[],
  ): Promise<{ deleted: number; failed: number }> {
    throw new Error('NativeProvider.deletePhotos: not implemented')
  }

  async getStorageInfo(_accountId: string): Promise<StorageInfo> {
    throw new Error('NativeProvider.getStorageInfo: not implemented')
  }

  async getSessionStatus(): Promise<{ valid: boolean; expiresSoon: boolean }> {
    throw new Error('NativeProvider.getSessionStatus: not implemented')
  }

  async refreshSession(): Promise<AuthResult> {
    throw new Error('NativeProvider.refreshSession: not implemented')
  }
}
