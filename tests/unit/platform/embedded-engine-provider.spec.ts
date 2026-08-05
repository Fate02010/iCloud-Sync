import { describe, expect, test, vi } from 'vitest'
import { EmbeddedEngineProvider } from '@electron/platform/embedded-engine-provider'

describe('EmbeddedEngineProvider', () => {
  test('uses the latest engine client after an engine replacement', async () => {
    const firstClient = { listMedia: vi.fn() }
    const secondClient = {
      listMedia: vi.fn(async () => ({ items: [], nextCursor: undefined })),
    }
    let currentClient = Promise.resolve(firstClient)
    const provider = new EmbeddedEngineProvider(() => currentClient as never, accountId => accountId)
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
    const provider = new EmbeddedEngineProvider(async () => client as never, accountId => accountId)

    await expect(provider.getCursorPage?.('account', undefined, 100)).resolves.toMatchObject({
      items: [{ remoteId: 'm1', fileSize: 4096 }],
      nextCursor: 'next',
    })
  })

  test('forwards media, album, and UTC date filters to the embedded engine', async () => {
    const client = {
      listMedia: vi.fn(async () => ({ items: [], nextCursor: undefined })),
    }
    const provider = new EmbeddedEngineProvider(async () => client as never, accountId => accountId)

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

  test('exposes catalog counts and rank pages within the selected scope', async () => {
    const client = {
      countMedia: vi.fn(async () => 9),
      listMedia: vi.fn(async () => ({ items: [], nextCursor: undefined })),
      authorizationStatus: vi.fn(async () => ({ authenticated: true as const, appleId: 'account', displayName: 'Account' })),
    }
    const provider = new EmbeddedEngineProvider(async () => client as never, accountId => accountId)

    await expect(provider.getCatalogCount?.('account', { type: 'album', id: 'album-1' })).resolves.toBe(9)
    await provider.getCatalogPage?.('account', {
      scope: { type: 'album', id: 'album-1' },
      cursor: '4',
      limit: 1,
      filters: { createdAfter: '2025-01-01T00:00:00.000Z', albumId: 'other-album' } as never,
    })

    expect(client.countMedia).toHaveBeenCalledWith({ albumId: 'album-1' })
    expect(client.listMedia).toHaveBeenCalledWith({
      cursor: '4',
      limit: 1,
      filters: { albumId: 'album-1', createdAfter: '2025-01-01T00:00:00.000Z' },
    })
  })

  test('rejects catalog reads for an account outside the active engine session', async () => {
    const client = {
      countMedia: vi.fn(async () => 9),
      authorizationStatus: vi.fn(async () => ({ authenticated: true as const, appleId: 'active-account', displayName: 'Active' })),
    }
    const provider = new EmbeddedEngineProvider(async () => client as never, accountId => accountId)

    await expect(provider.getCatalogCount?.('other-account', { type: 'library' })).rejects.toThrow('catalog account mismatch')
    expect(client.countMedia).not.toHaveBeenCalled()
  })

  test('rejects a catalog album scope without an id', async () => {
    const client = { authorizationStatus: vi.fn(async () => ({ authenticated: true as const, appleId: 'account', displayName: 'Account' })) }
    const provider = new EmbeddedEngineProvider(async () => client as never, accountId => accountId)

    await expect(provider.getCatalogCount?.('account', { type: 'album' } as never)).rejects.toThrow('catalog album scope requires id')
  })

  test('probes a monotonic catalog before enabling ranked date seeks', async () => {
    const client = {
      countMedia: vi.fn(async () => 9),
      listMedia: vi.fn(async ({ cursor }: { cursor?: string }) => ({
        items: [{ id: cursor ?? '0', filename: 'a.jpg', mediaType: 'photo', fileSize: 1, createdAt: {
          '0': '2026-08-03T00:00:00.000Z', '4': '2026-08-02T00:00:00.000Z', '8': '2026-08-01T00:00:00.000Z',
        }[cursor ?? '0'] }],
      })),
      authorizationStatus: vi.fn(async () => ({ authenticated: true as const, appleId: 'account', displayName: 'Account' })),
    }
    const provider = new EmbeddedEngineProvider(async () => client as never, accountId => accountId)

    await expect(provider.getCatalogCapabilities?.('account', { type: 'library' })).resolves.toEqual({
      nativeDateRange: false,
      rankedDateSeek: true,
      direction: 'descending',
    })
  })

  test('falls back when catalog rank samples are not monotonic', async () => {
    const client = {
      countMedia: vi.fn(async () => 3),
      listMedia: vi.fn(async ({ cursor }: { cursor?: string }) => ({
        items: [{ id: cursor ?? '0', filename: 'a.jpg', mediaType: 'photo', fileSize: 1, createdAt: {
          '0': '2026-08-01T00:00:00.000Z', '1': '2026-08-03T00:00:00.000Z', '2': '2026-08-02T00:00:00.000Z',
        }[cursor ?? '0'] }],
      })),
      authorizationStatus: vi.fn(async () => ({ authenticated: true as const, appleId: 'account', displayName: 'Account' })),
    }
    const provider = new EmbeddedEngineProvider(async () => client as never, accountId => accountId)

    await expect(provider.getCatalogCapabilities?.('account', { type: 'library' })).resolves.toEqual({
      nativeDateRange: false,
      rankedDateSeek: false,
      direction: 'unknown',
    })
  })

  test('falls back when catalog probing cannot obtain a count', async () => {
    const client = {
      countMedia: vi.fn(async () => { throw new Error('unavailable') }),
      authorizationStatus: vi.fn(async () => ({ authenticated: true as const, appleId: 'account', displayName: 'Account' })),
    }
    const provider = new EmbeddedEngineProvider(async () => client as never, accountId => accountId)

    await expect(provider.getCatalogCapabilities?.('account', { type: 'library' })).resolves.toEqual({
      nativeDateRange: false,
      rankedDateSeek: false,
      direction: 'unknown',
    })
  })

  test('emits safe catalog timing records without account or media identifiers', async () => {
    const records: Array<{ message: string; fields?: Record<string, unknown> }> = []
    const client = {
      listMedia: vi.fn(async () => ({
        items: [{ id: 'remote-asset', filename: 'private.jpg', mediaType: 'photo', fileSize: 1, createdAt: '2026-08-01T00:00:00Z' }],
        nextCursor: 'next',
      })),
      authorizationStatus: vi.fn(async () => ({ authenticated: true as const, appleId: 'apple-account', displayName: 'Account' })),
    }
    const provider = new EmbeddedEngineProvider(
      async () => client as never,
      accountId => accountId === 'account-secret' ? 'apple-account' : undefined,
      {
        logger: {
          info: (message, ...args) => records.push({ message, fields: args[0] as Record<string, unknown> | undefined }),
          warn: (message, ...args) => records.push({ message, fields: args[0] as Record<string, unknown> | undefined }),
          debug: (message, ...args) => records.push({ message, fields: args[0] as Record<string, unknown> | undefined }),
          error: () => undefined,
        },
        now: (() => {
          let value = 10
          return () => value += 2
        })(),
      },
    )

    await provider.getCatalogPage('account-secret', {
      scope: { type: 'library' }, cursor: undefined, limit: 20,
    })

    const operation = records.find(record => record.message === 'embedded catalog operation completed')
    expect(operation?.fields).toMatchObject({
      operation: 'catalog-page',
      scopeType: 'library',
      outcome: 'success',
      itemCount: 1,
      hasNextPage: true,
    })
    expect(operation?.fields?.durationMs).toEqual(expect.any(Number))
    const serialized = JSON.stringify(records)
    expect(serialized).not.toContain('account-secret')
    expect(serialized).not.toContain('remote-asset')
    expect(serialized).not.toContain('private.jpg')
    expect(serialized).toMatch(/accountHash/)
  })
})
