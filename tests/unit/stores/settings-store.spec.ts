import { describe, test, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings-store'
import type { AccountSettings, ElectronAPI, NetworkMode } from '@shared/ipc-types'
import { THEME_IDS } from '@shared/theme'

function defaultSettings(overrides: Partial<AccountSettings> = {}): AccountSettings {
  return {
    downloadDir: '/tmp/default',
    directoryStructure: 'year-month',
    concurrency: 3,
    autoRetry: true,
    maxRetryAttempts: 3,
    resumeDownloads: true,
    rememberLogin: true,
    tlsValidation: true,
    diskSpaceWarning: 10,
    language: 'zh-CN',
    theme: 'system',
    ...overrides,
  }
}

function mockElectronAPI(): ElectronAPI {
  return {
    auth: { login: vi.fn(), verify2FA: vi.fn(), logout: vi.fn() },
    account: { list: vi.fn(), switch: vi.fn(), remove: vi.fn() },
    photo: { list: vi.fn(), albums: vi.fn(), thumbnail: vi.fn(), detail: vi.fn() },
    previewCache: { getLimitMB: vi.fn(), setLimitMB: vi.fn(), clear: vi.fn() },
    download: {
      start: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      cancel: vi.fn(),
      retryFailed: vi.fn(),
    },
    sync: { start: vi.fn(), confirm: vi.fn() },
    delete: { execute: vi.fn() },
    system: {
      selectDirectory: vi.fn(),
      getDiskSpace: vi.fn(),
      getStorageInfo: vi.fn(),
    },
    settings: { get: vi.fn(), update: vi.fn() },
    network: { getMode: vi.fn(), setMode: vi.fn() },
    history: { list: vi.fn(), detail: vi.fn() },
  } as unknown as ElectronAPI
}

describe('settingsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = mockElectronAPI()
  })

  test('load fetches settings from main process and stores them', async () => {
    const settings = defaultSettings({ downloadDir: '/photos/acc-1', concurrency: 4 })
    ;(window.electronAPI.settings.get as ReturnType<typeof vi.fn>).mockResolvedValue(settings)

    const store = useSettingsStore()
    await store.load()

    expect(window.electronAPI.settings.get).toHaveBeenCalled()
    expect(store.settings).toEqual(settings)
    expect(store.loading).toBe(false)
  })

  test('update sends patch to main process and merges locally', async () => {
    const initial = defaultSettings({ downloadDir: '/photos/acc-1', concurrency: 3 })
    ;(window.electronAPI.settings.get as ReturnType<typeof vi.fn>).mockResolvedValue(initial)

    const store = useSettingsStore()
    await store.load()

    await store.update({ concurrency: 5 })

    expect(window.electronAPI.settings.update).toHaveBeenCalledWith({ concurrency: 5 })
    expect(store.settings?.concurrency).toBe(5)
    // Other fields preserved
    expect(store.settings?.downloadDir).toBe('/photos/acc-1')
  })

  test('does not merge a setting when persistence fails', async () => {
    const initial = defaultSettings({ theme: 'light' })
    ;(window.electronAPI.settings.get as ReturnType<typeof vi.fn>).mockResolvedValue(initial)
    ;(window.electronAPI.settings.update as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('write failed'),
    )

    const store = useSettingsStore()
    await store.load()

    await expect(store.update({ theme: 'forest' })).rejects.toThrow('write failed')
    expect(store.settings?.theme).toBe('light')
  })

  test.each(THEME_IDS.filter((theme) => theme !== 'system'))(
    'applies the %s theme to the document root',
    (theme) => {
      const store = useSettingsStore()

      store.applyTheme(theme)

      expect(document.documentElement.dataset.theme).toBe(theme)
    },
  )

  test('clears the document theme override for the system theme', () => {
    document.documentElement.dataset.theme = 'dark'
    const store = useSettingsStore()

    store.applyTheme('system')

    expect(document.documentElement.dataset.theme).toBeUndefined()
  })

  test('settings are isolated per account: switching reloads the other account settings', async () => {
    const accountASettings = defaultSettings({
      downloadDir: '/photos/acc-1',
      concurrency: 4,
      theme: 'dark',
    })
    const accountBSettings = defaultSettings({
      downloadDir: '/photos/acc-2',
      concurrency: 2,
      theme: 'light',
    })

    const getMock = window.electronAPI.settings.get as ReturnType<typeof vi.fn>
    getMock
      .mockResolvedValueOnce(accountASettings)
      .mockResolvedValueOnce(accountBSettings)

    const store = useSettingsStore()
    await store.load()
    expect(store.settings?.downloadDir).toBe('/photos/acc-1')
    expect(store.settings?.concurrency).toBe(4)
    expect(store.settings?.theme).toBe('dark')

    // Simulate account switch: store reloads settings for the new active account.
    await store.load()
    expect(store.settings?.downloadDir).toBe('/photos/acc-2')
    expect(store.settings?.concurrency).toBe(2)
    expect(store.settings?.theme).toBe('light')
  })

  test('loads, changes and clears the global preview cache setting', async () => {
    const previewCache = window.electronAPI.previewCache as {
      getLimitMB: ReturnType<typeof vi.fn>
      setLimitMB: ReturnType<typeof vi.fn>
      clear: ReturnType<typeof vi.fn>
    }
    previewCache.getLimitMB.mockResolvedValue(1024)

    const store = useSettingsStore()
    await store.loadPreviewCacheLimit()
    await store.setPreviewCacheLimit(512)
    await store.clearPreviewCache()

    expect(store.previewCacheLimitMB).toBe(512)
    expect(previewCache.setLimitMB).toHaveBeenCalledWith(512)
    expect(previewCache.clear).toHaveBeenCalled()
  })

  test('loads and changes the global network mode without account settings', async () => {
    const network = window.electronAPI.network as {
      getMode: ReturnType<typeof vi.fn>
      setMode: ReturnType<typeof vi.fn>
    }
    network.getMode.mockResolvedValue('system' satisfies NetworkMode)
    const store = useSettingsStore()

    await store.loadNetworkMode()
    await store.setNetworkMode('direct')

    expect(store.networkMode).toBe('direct')
    expect(network.setMode).toHaveBeenCalledWith('direct')
    expect(window.electronAPI.settings.get).not.toHaveBeenCalled()
  })
})
