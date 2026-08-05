import { describe, expect, test, vi } from 'vitest'
import { EmbeddedEngineProvider } from '@electron/platform/embedded-engine-provider'
import { FakeProvider } from '@electron/platform/fake-provider'
import { NativeProvider, type NativeAddon } from '@electron/platform/native-provider'
import { WebProvider } from '@electron/platform/web-provider'

function nativeAddon(permission: 'granted' | 'denied'): NativeAddon {
  return {
    getPhotosPermissionStatus: vi.fn(() => permission),
    authenticate: vi.fn(),
    verify2FA: vi.fn(),
    getPhotos: vi.fn(() => []),
    getAlbums: vi.fn(() => []),
    getThumbnail: vi.fn(() => Buffer.from('thumbnail')),
    downloadOriginal: vi.fn(() => Buffer.from('original')),
    deletePhotos: vi.fn(() => ({ deleted: 1, failed: 0 })),
    getStorageInfo: vi.fn(() => ({ total: 0, used: 0, photos: 0, videos: 0, other: 0 })),
    getSessionStatus: vi.fn(() => ({ valid: true, expiresSoon: false })),
    refreshSession: vi.fn(),
  }
}

describe('cloud delete capability', () => {
  test('Web 与嵌入式 Provider 声明云端删除不可用', async () => {
    const webProvider = new WebProvider()
    const embeddedProvider = new EmbeddedEngineProvider(
      async () => { throw new Error('not used') },
      () => 'apple-id',
    )

    await expect(webProvider.getCloudDeleteCapability('account-a')).resolves.toEqual({
      canDeleteCloud: false,
      reason: expect.any(String),
    })
    await expect(embeddedProvider.getCloudDeleteCapability('account-a')).resolves.toEqual({
      canDeleteCloud: false,
      reason: expect.any(String),
    })
  })

  test('Native Provider 只依据 Photos 权限报告能力，不调用删除 API', async () => {
    const addon = nativeAddon('granted')
    const provider = new NativeProvider(addon)
    await expect(provider.getCloudDeleteCapability('account-a')).resolves.toEqual({ canDeleteCloud: true })
    expect(addon.deletePhotos).not.toHaveBeenCalled()
    expect(addon.getPhotosPermissionStatus).toHaveBeenCalledTimes(1)

    const deniedAddon = nativeAddon('denied')
    const deniedProvider = new NativeProvider(deniedAddon)
    await expect(deniedProvider.getCloudDeleteCapability('account-a')).resolves.toMatchObject({
      canDeleteCloud: false,
      reason: expect.any(String),
    })
    expect(deniedAddon.deletePhotos).not.toHaveBeenCalled()
  })

  test('Fake Provider 对自动化测试关闭云端删除', async () => {
    await expect(new FakeProvider().getCloudDeleteCapability('account-a')).resolves.toMatchObject({
      canDeleteCloud: false,
      reason: expect.any(String),
    })
  })
})
