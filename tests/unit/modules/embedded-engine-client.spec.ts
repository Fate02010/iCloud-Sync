import { afterEach, describe, expect, test, vi } from 'vitest'
import { LoopbackEmbeddedEngineClient } from '@electron/modules/engine/embedded-engine-client'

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
