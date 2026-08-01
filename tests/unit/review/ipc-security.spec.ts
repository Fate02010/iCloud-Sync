import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IPC_CHANNELS, MAIN_TO_RENDERER_CHANNELS } from '@shared/constants'

const root = process.cwd()
const preloadSource = readFileSync(join(root, 'electron/preload.ts'), 'utf8')
const mainSource = readFileSync(join(root, 'electron/main.ts'), 'utf8')

describe('IPC security review', () => {
  test('preload exposes only fixed domain APIs and uses declared channels', () => {
    const apiDomainKeys = preloadSource
      .split('\n')
      .filter((line) => line.startsWith('  ') && line.endsWith(': {'))
      .map((line) => line.trim().slice(0, -3))
    expect(apiDomainKeys).toEqual([
      'auth', 'engine', 'account', 'photo', 'previewCache', 'download', 'directBackup', 'sync', 'delete', 'system', 'settings', 'history',
    ])
    expect(preloadSource).not.toMatch(/ipcRenderer\.(send|sendSync)\(/)
    expect(preloadSource).not.toMatch(/ipcRenderer\.invoke\([^I]/)
    expect(IPC_CHANNELS.PREVIEW_CACHE_SET_LIMIT).toBe('preview-cache:set-limit')
    expect(MAIN_TO_RENDERER_CHANNELS).toContain('download:progress')
  })

  test('main process keeps renderer Node access isolated', () => {
    expect(mainSource).toMatch(/contextIsolation:\s*true/)
    expect(mainSource).toMatch(/nodeIntegration:\s*false/)
    expect(mainSource).not.toMatch(/\bremote\b\s*:/)
  })
})
