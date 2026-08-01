import { describe, expect, test, vi } from 'vitest'
import { LoopbackEmbeddedEngineClient } from '@electron/modules/engine/embedded-engine-client'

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

  test('rejects malformed engine payloads', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: 'not-an-array' }), { status: 200 }))
    const client = new LoopbackEmbeddedEngineClient(43001, 'test-token', request)

    await expect(client.listMedia({ limit: 1, filters: {} })).rejects.toThrow('malformed')
  })
})
