import { describe, test, expect, vi } from 'vitest'
import { Readable } from 'node:stream'
import {
  NativeProvider,
  NativeProviderError,
  loadNativeAddon,
  type NativeAddon,
  type NativePhotoRecord,
  type NativeAlbumRecord,
} from '@electron/platform/native-provider'
import { ProviderFactory } from '@electron/platform/provider-factory'
import { WebProvider } from '@electron/platform/web-provider'
import type { PhotoListOptions } from '@shared/ipc-types'
import type { Logger } from '@electron/utils/logger'

/** 构造 mock addon，默认权限为 granted，所有方法返回安全空值。 */
function createMockAddon(overrides: Partial<NativeAddon> = {}): NativeAddon {
  return {
    getPhotosPermissionStatus: () => 'granted',
    authenticate: () => ({
      status: 'authenticated' as const,
      accountId: 'acc-1',
      appleId: 'user@icloud.com',
      displayName: 'Test User',
    }),
    verify2FA: () => ({
      status: 'authenticated' as const,
      accountId: 'acc-1',
      appleId: 'user@icloud.com',
      displayName: 'Test User',
    }),
    getPhotos: () => [],
    getAlbums: () => [],
    getThumbnail: () => Buffer.from('thumb'),
    downloadOriginal: () => Buffer.from('original'),
    deletePhotos: () => ({ deleted: 0, failed: 0 }),
    getStorageInfo: () => ({
      total: 100,
      used: 30,
      photos: 20,
      videos: 10,
      other: 0,
    }),
    getSessionStatus: () => ({ valid: true, expiresSoon: false }),
    refreshSession: () => ({
      status: 'authenticated' as const,
      accountId: 'acc-1',
      appleId: 'user@icloud.com',
      displayName: 'Test User',
    }),
    ...overrides,
  }
}

const ACCOUNT_ID = 'acc-1'
const PAGE_OPTIONS: PhotoListOptions = { page: 1, pageSize: 50 }

describe('NativeProvider', () => {
  test('records native storage queries with an internal account ID only', async () => {
    const records: unknown[][] = []
    const logger: Logger = {
      info: (_message, ...context) => records.push(context),
      warn: () => {},
      error: () => {},
      debug: () => {},
    }
    const provider = new NativeProvider(createMockAddon(), { logger })

    await provider.getStorageInfo(ACCOUNT_ID)

    expect(records).toEqual([[
      { module: 'native-provider', operation: 'storage-info', accountId: ACCOUNT_ID, outcome: 'success' },
    ]])
  })

  describe('Photos 权限检查', () => {
    test('missing Photos permission returns system permission error', async () => {
      const provider = new NativeProvider(
        createMockAddon({ getPhotosPermissionStatus: () => 'denied' }),
      )
      await expect(provider.getPhotoList(ACCOUNT_ID, PAGE_OPTIONS)).rejects.toMatchObject({
        code: 'system:permission_denied',
      })
    })

    test('not_determined permission also returns system permission error', async () => {
      const provider = new NativeProvider(
        createMockAddon({ getPhotosPermissionStatus: () => 'not_determined' }),
      )
      await expect(provider.getAlbumList(ACCOUNT_ID)).rejects.toMatchObject({
        code: 'system:permission_denied',
      })
    })

    test('permission error is NativeProviderError instance', async () => {
      const provider = new NativeProvider(
        createMockAddon({ getPhotosPermissionStatus: () => 'restricted' }),
      )
      await expect(provider.getThumbnail('p1')).rejects.toBeInstanceOf(NativeProviderError)
    })

    test('granted permission does not throw on photo operations', async () => {
      const provider = new NativeProvider(createMockAddon())
      await expect(provider.getPhotoList(ACCOUNT_ID, PAGE_OPTIONS)).resolves.toEqual([])
    })

    test('authenticate does not require Photos permission', async () => {
      const provider = new NativeProvider(
        createMockAddon({ getPhotosPermissionStatus: () => 'denied' }),
      )
      await expect(provider.authenticate('user@icloud.com', 'pass')).resolves.toMatchObject({
        status: 'authenticated',
      })
    })

    test('getStorageInfo does not require Photos permission', async () => {
      const provider = new NativeProvider(
        createMockAddon({ getPhotosPermissionStatus: () => 'denied' }),
      )
      const result = await provider.getStorageInfo(ACCOUNT_ID)
      expect(result.total).toBe(100)
    })

    test('downloadOriginal checks permission before calling addon', async () => {
      const getThumbnail = vi.fn(() => Buffer.from('x'))
      const provider = new NativeProvider(
        createMockAddon({
          getPhotosPermissionStatus: () => 'denied',
          getThumbnail,
        }),
      )
      await expect(provider.getThumbnail('p1')).rejects.toMatchObject({
        code: 'system:permission_denied',
      })
      expect(getThumbnail).not.toHaveBeenCalled()
    })
  })

  describe('addon 加载失败与 factory 降级', () => {
    test('loadNativeAddon throws when .node file is absent', () => {
      expect(() => loadNativeAddon()).toThrow(/native addon not available/)
    })

    test('factory falls back to WebProvider when addon load fails on darwin', () => {
      const factory = new ProviderFactory()
      expect(factory.create('darwin')).toBeInstanceOf(WebProvider)
    })

    test('factory fallback invokes onFallback with safe reason', () => {
      const onFallback = vi.fn()
      const factory = new ProviderFactory({ onFallback })
      factory.create('darwin')
      expect(onFallback).toHaveBeenCalledWith({ kind: 'native_unavailable' })
    })

    test('factory with injected mock addon returns NativeProvider on darwin', () => {
      const addon = createMockAddon()
      const factory = new ProviderFactory({
        createNative: () => new NativeProvider(addon),
      })
      expect(factory.create('darwin')).toBeInstanceOf(NativeProvider)
    })
  })

  describe('原生对象到 shared models 映射', () => {
    test('getPhotoList maps NativePhotoRecord to PhotoMetadata with downloaded=false', async () => {
      const records: NativePhotoRecord[] = [
        {
          id: 'p1',
          remoteId: 'remote-1',
          filename: 'IMG_001.jpg',
          fileType: 'photo',
          mimeType: 'image/jpeg',
          fileSize: 1024,
          width: 4032,
          height: 3024,
          takenAt: '2026-01-01T00:00:00Z',
        },
      ]
      const provider = new NativeProvider(
        createMockAddon({ getPhotos: () => records }),
      )
      const result = await provider.getPhotoList(ACCOUNT_ID, PAGE_OPTIONS)
      expect(result).toEqual([
        {
          id: 'p1',
          remoteId: 'remote-1',
          filename: 'IMG_001.jpg',
          fileType: 'photo',
          mimeType: 'image/jpeg',
          fileSize: 1024,
          width: 4032,
          height: 3024,
          takenAt: '2026-01-01T00:00:00Z',
          albumId: undefined,
          downloaded: false,
        },
      ])
    })

    test('getAlbumList maps NativeAlbumRecord to Album', async () => {
      const records: NativeAlbumRecord[] = [
        {
          id: 'a1',
          remoteId: 'r-a1',
          name: 'Favorites',
          photoCount: 10,
          source: 'user',
        },
      ]
      const provider = new NativeProvider(
        createMockAddon({ getAlbums: () => records }),
      )
      const result = await provider.getAlbumList(ACCOUNT_ID)
      expect(result).toEqual([
        {
          id: 'a1',
          remoteId: 'r-a1',
          name: 'Favorites',
          photoCount: 10,
          source: 'user',
        },
      ])
    })

    test('getStorageInfo maps NativeStorageInfo and computes free', async () => {
      const provider = new NativeProvider(
        createMockAddon({
          getStorageInfo: () => ({
            total: 200,
            used: 50,
            photos: 30,
            videos: 20,
            other: 0,
          }),
        }),
      )
      const result = await provider.getStorageInfo(ACCOUNT_ID)
      expect(result).toEqual({
        total: 200,
        used: 50,
        photos: 30,
        videos: 20,
        other: 0,
        free: 150,
      })
    })

    test('getStorageInfo clamps free to non-negative when used exceeds total', async () => {
      const provider = new NativeProvider(
        createMockAddon({
          getStorageInfo: () => ({
            total: 100,
            used: 150,
            photos: 0,
            videos: 0,
            other: 0,
          }),
        }),
      )
      const result = await provider.getStorageInfo(ACCOUNT_ID)
      expect(result.free).toBe(0)
    })

    test('native records do not leak to business layer as shared models', async () => {
      const record: NativePhotoRecord = {
        id: 'p1',
        remoteId: 'remote-1',
        filename: 'IMG_001.jpg',
        fileType: 'photo',
        mimeType: 'image/jpeg',
        fileSize: 1024,
        width: 4032,
        height: 3024,
        takenAt: '2026-01-01T00:00:00Z',
      }
      const provider = new NativeProvider(
        createMockAddon({ getPhotos: () => [record] }),
      )
      const result = await provider.getPhotoList(ACCOUNT_ID, PAGE_OPTIONS)
      // 返回对象必须是新引用，不是 addon 原始记录
      expect(result[0]).not.toBe(record)
      // PhotoMetadata 有 downloaded 字段，NativePhotoRecord 没有
      expect(result[0]).toHaveProperty('downloaded', false)
      // 不应携带 Swift 侧的额外字段（如有）
      const keys = Object.keys(result[0]).sort()
      expect(keys).toEqual(
        [
          'albumId',
          'downloaded',
          'filename',
          'fileSize',
          'fileType',
          'height',
          'id',
          'localPath',
          'mimeType',
          'remoteId',
          'takenAt',
          'width',
        ].sort(),
      )
    })

    test('authenticate maps NativeAuthResult to shared AuthResult', async () => {
      const provider = new NativeProvider(
        createMockAddon({
          authenticate: () => ({
            status: 'waiting_2fa',
          }),
        }),
      )
      const result = await provider.authenticate('user@icloud.com', 'pass')
      expect(result).toEqual({ status: 'waiting_2fa' })
    })

    test('authenticate maps locked status with unlockAt', async () => {
      const provider = new NativeProvider(
        createMockAddon({
          authenticate: () => ({
            status: 'locked',
            unlockAt: 1700000000000,
          }),
        }),
      )
      const result = await provider.authenticate('user@icloud.com', 'pass')
      expect(result.status).toBe('locked')
      expect(result.unlockAt).toBe(1700000000000)
    })

    test('authenticate maps not_authenticated with error', async () => {
      const provider = new NativeProvider(
        createMockAddon({
          authenticate: () => ({
            status: 'not_authenticated',
            errorCode: 'auth:server_unavailable',
            errorMessage: 'apple service down',
          }),
        }),
      )
      const result = await provider.authenticate('user@icloud.com', 'pass')
      expect(result.status).toBe('not_authenticated')
      expect(result.error).toEqual({
        code: 'auth:server_unavailable',
        message: 'apple service down',
      })
    })
  })

  describe('mock addon 操作', () => {
    test('getPhotoList returns multiple photos in order', async () => {
      const records: NativePhotoRecord[] = [
        {
          id: 'p1',
          remoteId: 'r1',
          filename: 'a.jpg',
          fileType: 'photo',
          mimeType: 'image/jpeg',
          fileSize: 1,
          width: 1,
          height: 1,
          takenAt: '2026-01-01T00:00:00Z',
        },
        {
          id: 'p2',
          remoteId: 'r2',
          filename: 'b.jpg',
          fileType: 'photo',
          mimeType: 'image/jpeg',
          fileSize: 2,
          width: 2,
          height: 2,
          takenAt: '2026-01-02T00:00:00Z',
        },
      ]
      const provider = new NativeProvider(createMockAddon({ getPhotos: () => records }))
      const result = await provider.getPhotoList(ACCOUNT_ID, PAGE_OPTIONS)
      expect(result).toHaveLength(2)
      expect(result[0].id).toBe('p1')
      expect(result[1].id).toBe('p2')
    })

    test('getThumbnail returns Buffer from addon', async () => {
      const buf = Buffer.from([1, 2, 3])
      const provider = new NativeProvider(createMockAddon({ getThumbnail: () => buf }))
      const result = await provider.getThumbnail('p1')
      expect(result).toBe(buf)
    })

    test('downloadOriginal wraps Buffer in ReadableStream', async () => {
      const buf = Buffer.from('original-data')
      const provider = new NativeProvider(
        createMockAddon({ downloadOriginal: () => buf }),
      )
      const stream = await provider.downloadOriginal('p1')
      expect(stream).toBeInstanceOf(Readable)
      const chunks: Buffer[] = []
      for await (const chunk of stream) {
        chunks.push(chunk as Buffer)
      }
      expect(Buffer.concat(chunks)).toEqual(buf)
    })

    test('deletePhotos returns deleted and failed counts from addon', async () => {
      const provider = new NativeProvider(
        createMockAddon({ deletePhotos: () => ({ deleted: 3, failed: 1 }) }),
      )
      const result = await provider.deletePhotos(['p1', 'p2', 'p3', 'p4'])
      expect(result).toEqual({ deleted: 3, failed: 1 })
    })

    test('getStorageInfo returns mapped storage info', async () => {
      const provider = new NativeProvider(
        createMockAddon({
          getStorageInfo: () => ({
            total: 1000,
            used: 400,
            photos: 300,
            videos: 100,
            other: 0,
          }),
        }),
      )
      const result = await provider.getStorageInfo(ACCOUNT_ID)
      expect(result.total).toBe(1000)
      expect(result.free).toBe(600)
    })

    test('verify2FA returns mapped auth result', async () => {
      const provider = new NativeProvider(createMockAddon())
      const result = await provider.verify2FA('123456')
      expect(result.status).toBe('authenticated')
      expect(result.userInfo?.accountId).toBe('acc-1')
    })

    test('getSessionStatus returns session status from addon', async () => {
      const provider = new NativeProvider(
        createMockAddon({
          getSessionStatus: () => ({ valid: false, expiresSoon: true }),
        }),
      )
      const result = await provider.getSessionStatus()
      expect(result).toEqual({ valid: false, expiresSoon: true })
    })

    test('refreshSession returns mapped auth result', async () => {
      const provider = new NativeProvider(createMockAddon())
      const result = await provider.refreshSession()
      expect(result.status).toBe('authenticated')
    })
  })
})
