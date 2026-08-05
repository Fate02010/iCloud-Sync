import { afterEach, describe, expect, test, vi } from 'vitest'
import { LoopbackEmbeddedEngineClient } from '@electron/modules/engine/embedded-engine-client'
import { Readable } from 'node:stream'

afterEach(() => {
  vi.useRealTimers()
})

describe('LoopbackEmbeddedEngineClient', () => {
  test('uses loopback bearer requests for media metadata', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.listMedia({ limit: 50, filters: {} })).resolves.toEqual({ items: [] })
    expect(request).toHaveBeenCalledWith('http://127.0.0.1:43001/media', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer test-token' }), redirect: 'error',
    }))
  })

  test('posts scoped count requests without accepting sensitive response fields', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ count: 3 }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.countMedia({ albumId: 'album-1' })).resolves.toBe(3)
    expect(request).toHaveBeenCalledWith('http://127.0.0.1:43001/media/count', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ filters: { albumId: 'album-1' } }),
      headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
    }))
  })

  test('rejects malformed media counts', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ count: -1 }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.countMedia({})).rejects.toThrow('malformed media count')
  })

  test('rejects count responses containing a token or extra field', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ count: 3, token: 'secret' }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.countMedia({})).rejects.toThrow('secret')
  })

  test('rejects count response envelopes with unexpected fields', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ count: 3, source: 'private' }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.countMedia({})).rejects.toThrow('malformed media count')
  })

  test('preserves arbitrary numeric cursors and optional filters for rank probes', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await client.listMedia({
      cursor: '137',
      limit: 1,
      filters: { albumId: 'album-1', createdAfter: '2025-01-01T00:00:00.000Z' },
    })

    expect(request).toHaveBeenCalledWith('http://127.0.0.1:43001/media', expect.objectContaining({
      body: JSON.stringify({
        cursor: '137',
        limit: 1,
        filters: { albumId: 'album-1', createdAfter: '2025-01-01T00:00:00.000Z' },
      }),
    }))
  })

  test('maps a structured loopback failure without exposing fetch implementation errors', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'engine_service_unavailable' }), { status: 503 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.listMedia({ limit: 20, filters: {} })).rejects.toMatchObject({
      code: 'engine_service_unavailable',
      status: 503,
    })
  })

  test('returns a readable original stream without buffering through arrayBuffer', async () => {
    const response = new Response(new Uint8Array([1, 2, 3]), { status: 200 })
    const arrayBuffer = vi.spyOn(response, 'arrayBuffer')
    const request = vi.fn().mockResolvedValue(response)
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    const stream = await client.original('remote-1')
    expect(stream).toBeInstanceOf(Readable)
    const chunks: Buffer[] = []
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))

    expect(Buffer.concat(chunks)).toEqual(Buffer.from([1, 2, 3]))
    expect(arrayBuffer).not.toHaveBeenCalled()
  })

  test('rejects a browser authorization URL without a per-flow nonce', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      authorizationUrl: 'http://127.0.0.1:43001/authorization',
    }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.authorize()).rejects.toThrow('malformed authorization response')
  })

  test('rejects engine responses containing credentials', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [], token: 'secret' }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.listMedia({ limit: 1, filters: {} })).rejects.toThrow('secret')
  })

  test('accepts only a known safe browser authorization failure', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ authenticated: false, lastFailure: 'network_unavailable' }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.authorizationStatus()).resolves.toEqual({ authenticated: false, lastFailure: 'network_unavailable' })
  })

  test('rejects an unknown browser authorization failure', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ authenticated: false, lastFailure: 'response from apple: secret' }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.authorizationStatus()).rejects.toThrow('malformed authorization failure')
  })

  test('rejects malformed engine payloads', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: 'not-an-array' }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.listMedia({ limit: 1, filters: {} })).rejects.toThrow('malformed')
  })

  test('rejects media metadata with an invalid creation timestamp', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      items: [{ id: 'm1', filename: 'a.jpg', mediaType: 'photo', createdAt: 'not-a-date', fileSize: 1 }],
    }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.listMedia({ limit: 1, filters: {} })).rejects.toThrow('malformed media item')
  })

  test('rejects media pages containing signed URLs or unexpected fields', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      items: [{ id: 'm1', filename: 'a.jpg', mediaType: 'photo', createdAt: '2026-08-01T00:00:00.000Z', fileSize: 1, signedUrl: 'https://private.invalid' }],
      originalUrl: 'https://private.invalid/original',
    }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.listMedia({ limit: 1, filters: {} })).rejects.toThrow('secret')
  })

  test('rejects media page envelopes with unexpected fields', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [], source: 'private' }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.listMedia({ limit: 1, filters: {} })).rejects.toThrow('malformed media response')
  })

  test('fails a stalled thumbnail request after the bounded wait', async () => {
    vi.useFakeTimers()
    const request: typeof fetch = (_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    const result = client.thumbnail('media-1', 256)
    const expectation = expect(result).rejects.toMatchObject({ code: 'thumbnail_timeout' })
    await vi.advanceTimersByTimeAsync(30_000)

    await expectation
  })

  test('preserves a safe upstream thumbnail failure code and local status', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'thumbnail_network_unavailable' }), { status: 504 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.thumbnail('media-1', 256)).rejects.toMatchObject({
      code: 'thumbnail_network_unavailable',
      status: 504,
    })
  })

  test('preserves the cache metadata missing code so the renderer can refresh safely', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'thumbnail_metadata_missing' }), { status: 409 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.thumbnail('media-1', 256)).rejects.toMatchObject({
      code: 'thumbnail_metadata_missing',
      status: 409,
    })
  })

  test('requests that the loopback engine clears its authenticated session', async () => {
    const request = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.logout()).resolves.toBeUndefined()

    expect(request).toHaveBeenCalledWith('http://127.0.0.1:43001/auth/logout', expect.objectContaining({
      method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer test-token' }), redirect: 'error',
    }))
  })
})
