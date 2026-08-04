import { describe, expect, test, vi } from 'vitest'
import { EmbeddedEngineProvider } from '@electron/platform/embedded-engine-provider'

describe('EmbeddedEngineProvider', () => {
  test('uses the latest engine client after an engine replacement', async () => {
    const firstClient = { listMedia: vi.fn() }
    const secondClient = {
      listMedia: vi.fn(async () => ({ items: [], nextCursor: undefined })),
    }
    let currentClient = Promise.resolve(firstClient)
    const provider = new EmbeddedEngineProvider(() => currentClient as never)
    currentClient = Promise.resolve(secondClient)

    await provider.getPhotoPage('account', { page: 1, pageSize: 20, type: 'all' })

    expect(secondClient.listMedia).toHaveBeenCalledOnce()
    expect(firstClient.listMedia).not.toHaveBeenCalled()
  })

  test('exposes cursor pages and maps the original file size', async () => {
    const client = {
      listMedia: vi.fn(async () => ({
        items: [{ id: 'm1', filename: 'a.jpg', mediaType: 'photo', createdAt: '2026-08-01T00:00:00Z', fileSize: 4096 }],
        nextCursor: 'next',
      })),
    }
    const provider = new EmbeddedEngineProvider(async () => client as never)

    await expect(provider.getCursorPage?.('account', undefined, 100)).resolves.toMatchObject({
      items: [{ remoteId: 'm1', fileSize: 4096 }],
      nextCursor: 'next',
    })
  })

  test('forwards media, album, and UTC date filters to the embedded engine', async () => {
    const client = {
      listMedia: vi.fn(async () => ({ items: [], nextCursor: undefined })),
    }
    const provider = new EmbeddedEngineProvider(async () => client as never)

    await provider.getPhotoPage('account', {
      page: 1,
      pageSize: 20,
      type: 'video',
      albumId: 'album-1',
      dateFrom: '2025-03-01',
      dateTo: '2025-03-31',
    })

    expect(client.listMedia).toHaveBeenCalledWith({
      cursor: '0',
      limit: 20,
      filters: {
        albumId: 'album-1',
        mediaType: 'video',
        createdAfter: '2025-03-01T00:00:00.000Z',
        createdBefore: '2025-03-31T23:59:59.999Z',
      },
    })
  })
})
