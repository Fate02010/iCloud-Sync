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
})
