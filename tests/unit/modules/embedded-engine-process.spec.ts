import { PassThrough } from 'node:stream'
import { EventEmitter } from 'node:events'
import { describe, expect, test, vi } from 'vitest'
import { startEmbeddedEngine } from '@electron/modules/engine/embedded-engine-process'

describe('startEmbeddedEngine', () => {
  test('starts a shell-free child with an ephemeral bearer secret', () => {
    const ready = new PassThrough()
    const child = Object.assign(new EventEmitter(), { stdio: [null, null, null, ready], kill: vi.fn() })
    const spawn = vi.fn().mockReturnValue(child)

    startEmbeddedEngine('/resources/engine', spawn)

    expect(spawn).toHaveBeenCalledWith('/resources/engine', [], expect.objectContaining({
      shell: false, stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
      env: expect.objectContaining({ ICLOUD_ENGINE_TOKEN: expect.any(String) }),
    }))
  })

  test('passes direct mode through the child environment', () => {
    const ready = new PassThrough()
    const child = Object.assign(new EventEmitter(), { stdio: [null, null, null, ready], kill: vi.fn() })
    const spawn = vi.fn().mockReturnValue(child)

    startEmbeddedEngine('/resources/engine', { dataDirectory: '/runtime', networkMode: 'direct' }, spawn)

    expect(spawn).toHaveBeenCalledWith('/resources/engine', [], expect.objectContaining({
      env: expect.objectContaining({
        ICLOUD_ENGINE_DATA_DIR: '/runtime',
        ICLOUD_ENGINE_NETWORK_MODE: 'direct',
      }),
    }))
  })

  test('keeps waiting for a packaged engine after ten seconds', async () => {
    vi.useFakeTimers()
    try {
      const ready = new PassThrough()
      const child = Object.assign(new EventEmitter(), { stdio: [null, null, null, ready], kill: vi.fn() })
      const process = startEmbeddedEngine('/resources/engine', vi.fn().mockReturnValue(child))
      let settled = false
      void process.ready.finally(() => { settled = true }).catch(() => undefined)

      await vi.advanceTimersByTimeAsync(10_000)

      expect(settled).toBe(false)
      process.stop()
    } finally {
      vi.clearAllTimers()
      vi.useRealTimers()
    }
  })
})
