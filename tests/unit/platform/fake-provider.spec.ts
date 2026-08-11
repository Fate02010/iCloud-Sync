import { describe, test, expect } from 'vitest'
import { Readable } from 'node:stream'
import { FakeProvider } from '@electron/platform/fake-provider'
import type { PhotoMetadata, Album, StorageInfo } from '@shared/ipc-types'

const samplePhotos: PhotoMetadata[] = [
  {
    id: 'p1',
    remoteId: 'r1',
    filename: 'a.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 100,
    width: 10,
    height: 10,
    takenAt: '2025-01-01T00:00:00Z',
    downloaded: false,
  },
  {
    id: 'p2',
    remoteId: 'r2',
    filename: 'b.mov',
    fileType: 'video',
    mimeType: 'video/quicktime',
    fileSize: 200,
    width: 20,
    height: 20,
    takenAt: '2025-01-02T00:00:00Z',
    downloaded: false,
  },
]

const sampleAlbums: Album[] = [
  { id: 'al1', remoteId: 'ral1', name: 'Recents', photoCount: 2, source: 'smart' },
]

const sampleStorage: StorageInfo = {
  total: 1024,
  used: 512,
  photos: 1,
  videos: 1,
  other: 0,
  free: 512,
}

describe('FakeProvider authentication flow', () => {
  test('login returns waiting_2fa then verify2FA returns authenticated', async () => {
    const provider = new FakeProvider({
      photos: samplePhotos,
      authMode: '2fa',
      twoFAMode: 'success',
    })

    const loginResult = await provider.authenticate('user@icloud.example', 'pwd')
    expect(loginResult.status).toBe('waiting_2fa')

    const verifyResult = await provider.verify2FA('123456')
    expect(verifyResult.status).toBe('authenticated')
    expect(verifyResult.userInfo).toBeDefined()
    expect(verifyResult.userInfo?.appleId).toBe('user@icloud.example')
  })

  test('immediate authMode returns authenticated without 2FA', async () => {
    const provider = new FakeProvider({ authMode: 'immediate' })
    const result = await provider.authenticate('user@icloud.example', 'pwd')
    expect(result.status).toBe('authenticated')
    expect(result.userInfo).toBeDefined()
    expect(result.userInfo?.appleId).toBe('user@icloud.example')
  })

  test('auth_fail mode returns not_authenticated with error', async () => {
    const provider = new FakeProvider({ authMode: 'auth_fail' })
    const result = await provider.authenticate('user@icloud.example', 'pwd')
    expect(result.status).toBe('not_authenticated')
    expect(result.error).toBeDefined()
  })

  test('invalid 2FA code keeps waiting_2fa with remaining attempts', async () => {
    const provider = new FakeProvider({ twoFAMode: 'invalid_code' })
    await provider.authenticate('user@icloud.example', 'pwd')
    const result = await provider.verify2FA('000000')
    expect(result.status).toBe('waiting_2fa')
    expect(result.remainingAttempts).toBeGreaterThan(0)
    expect(result.error).toBeDefined()
  })

  test('locked 2FA returns locked status with unlockAt in the future', async () => {
    const provider = new FakeProvider({ twoFAMode: 'locked' })
    await provider.authenticate('user@icloud.example', 'pwd')
    const before = Date.now()
    const result = await provider.verify2FA('000000')
    expect(result.status).toBe('locked')
    expect(result.unlockAt).toBeGreaterThan(before)
  })
})

describe('FakeProvider data operations', () => {
  test('reproduces a duplicate identity across the configured provider page boundary', async () => {
    const unique = Array.from({ length: 25 }, (_, index): PhotoMetadata => ({
      ...samplePhotos[0],
      id: `p-${index}`,
      remoteId: `r-${index}`,
    }))
    const provider = new FakeProvider({
      photos: [...unique.slice(0, 20), unique[19], ...unique.slice(20)],
      cursorPageMaxSize: 20,
    })

    const first = await provider.getCursorPage('account-a', undefined, 100)
    const second = await provider.getCursorPage('account-a', first.nextCursor, 100)

    expect(first.items).toHaveLength(20)
    expect(second.items).toHaveLength(6)
    expect(first.items.at(-1)?.remoteId).toBe(second.items[0]?.remoteId)
  })

  test('getPhotoList returns fixture photos', async () => {
    const provider = new FakeProvider({ photos: samplePhotos })
    const result = await provider.getPhotoList('acc1', { page: 1, pageSize: 10 })
    expect(result).toHaveLength(2)
    expect(result[0].id).toBe('p1')
  })

  test('getPhotoList applies media and date filters used by the fake Electron flow', async () => {
    const provider = new FakeProvider({ photos: samplePhotos })

    const photos = await provider.getPhotoList('acc1', {
      page: 1,
      pageSize: 10,
      type: 'photo',
      dateFrom: '2025-01-01T00:00:00.000Z',
      dateTo: '2025-01-01T23:59:59.999Z',
    })

    expect(photos.map(photo => photo.id)).toEqual(['p1'])
  })

  test('getCursorPage returns bounded pages with an opaque next cursor', async () => {
    const provider = new FakeProvider({ photos: samplePhotos })

    await expect(provider.getCursorPage?.('acc1', undefined, 1)).resolves.toEqual({
      items: [samplePhotos[0]],
      nextCursor: '1',
    })
    await expect(provider.getCursorPage?.('acc1', '1', 1)).resolves.toEqual({
      items: [samplePhotos[1]],
    })
  })

  test('getAlbumList returns fixture albums', async () => {
    const provider = new FakeProvider({ albums: sampleAlbums })
    const result = await provider.getAlbumList('acc1')
    expect(result).toHaveLength(1)
    expect(result[0].name).toBe('Recents')
  })

  test('getThumbnail returns a Buffer', async () => {
    const provider = new FakeProvider()
    const result = await provider.getThumbnail('p1')
    expect(Buffer.isBuffer(result)).toBe(true)
  })

  test('downloadOriginal returns a readable stream', async () => {
    const provider = new FakeProvider()
    const stream = await provider.downloadOriginal('p1')
    expect(stream).toBeInstanceOf(Readable)
  })

  test('deletePhotos reports deleted and failed counts', async () => {
    const provider = new FakeProvider({
      deleteFailureIds: new Set(['p2', 'p3']),
    })
    const result = await provider.deletePhotos(['p1', 'p2', 'p3'])
    expect(result.deleted).toBe(1)
    expect(result.failed).toBe(2)
  })

  test('getStorageInfo returns fixture storage', async () => {
    const provider = new FakeProvider({ storageInfo: sampleStorage })
    const result = await provider.getStorageInfo('acc1')
    expect(result.total).toBe(1024)
    expect(result.photos).toBe(1)
  })

  test('getSessionStatus reflects authentication state', async () => {
    const provider = new FakeProvider({ authMode: '2fa', twoFAMode: 'success' })
    expect((await provider.getSessionStatus()).valid).toBe(false)
    await provider.authenticate('user@icloud.example', 'pwd')
    await provider.verify2FA('123456')
    expect((await provider.getSessionStatus()).valid).toBe(true)
  })

  test('refreshSession returns not_authenticated when no session', async () => {
    const provider = new FakeProvider()
    const result = await provider.refreshSession()
    expect(result.status).toBe('not_authenticated')
  })
})

describe('FakeProvider error injection', () => {
  test('network error injected into getPhotoList', async () => {
    const provider = new FakeProvider({ injectNetworkError: true })
    await expect(
      provider.getPhotoList('acc1', { page: 1, pageSize: 10 }),
    ).rejects.toThrow(/network/)
  })

  test('network error injected into getAlbumList', async () => {
    const provider = new FakeProvider({ injectNetworkError: true })
    await expect(provider.getAlbumList('acc1')).rejects.toThrow(/network/)
  })

  test('network error injected into getThumbnail', async () => {
    const provider = new FakeProvider({ injectNetworkError: true })
    await expect(provider.getThumbnail('p1')).rejects.toThrow(/network/)
  })

  test('network error injected into getStorageInfo', async () => {
    const provider = new FakeProvider({ injectNetworkError: true })
    await expect(provider.getStorageInfo('acc1')).rejects.toThrow(/network/)
  })

  test('download error injected into downloadOriginal', async () => {
    const provider = new FakeProvider({ injectDownloadError: true })
    await expect(provider.downloadOriginal('p1')).rejects.toThrow(/download/)
  })

  test('partial delete failure returns correct counts', async () => {
    const provider = new FakeProvider({
      deleteFailureIds: new Set(['fail1', 'fail2']),
    })
    const result = await provider.deletePhotos(['ok1', 'fail1', 'ok2', 'fail2'])
    expect(result.deleted).toBe(2)
    expect(result.failed).toBe(2)
  })
})
