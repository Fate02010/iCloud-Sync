import { describe, expect, test, vi } from 'vitest'
import { configureSingleInstance, startApplication } from '@electron/modules/system/application-startup'

describe('application startup', () => {
  test('loads the renderer only after the main process bootstrap completes', async () => {
    const events: string[] = []
    const window = { id: 'main-window' }

    await startApplication({
      createWindow: () => {
        events.push('window')
        return window
      },
      bootstrap: async (createdWindow) => {
        expect(createdWindow).toBe(window)
        events.push('bootstrap')
      },
      loadRenderer: async (createdWindow) => {
        expect(createdWindow).toBe(window)
        events.push('renderer')
      },
    })

    expect(events).toEqual(['window', 'bootstrap', 'renderer'])
  })

  test('focuses the existing application when a second instance is launched', () => {
    let secondInstance: (() => void) | undefined
    const focusExisting = vi.fn()
    const app = {
      requestSingleInstanceLock: vi.fn(() => true),
      on: vi.fn((_event: string, listener: () => void) => {
        secondInstance = listener
      }),
      quit: vi.fn(),
    }

    expect(configureSingleInstance(app, focusExisting)).toBe(true)
    secondInstance?.()

    expect(focusExisting).toHaveBeenCalledOnce()
    expect(app.quit).not.toHaveBeenCalled()
  })

  test('quits a secondary process instead of opening a second session owner', () => {
    const app = {
      requestSingleInstanceLock: vi.fn(() => false),
      on: vi.fn(),
      quit: vi.fn(),
    }

    expect(configureSingleInstance(app, vi.fn())).toBe(false)
    expect(app.quit).toHaveBeenCalledOnce()
    expect(app.on).not.toHaveBeenCalled()
  })
})
