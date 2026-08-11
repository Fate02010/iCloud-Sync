import { defineComponent, nextTick } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { useGlobalPreferences } from '@/composables/use-global-preferences'
import { useAccountStore } from '@/stores/account-store'
import type { AccountInfo, AccountSettings, ElectronAPI } from '@shared/ipc-types'

function account(id: string): AccountInfo {
  return {
    id,
    appleId: `${id}@example.com`,
    displayName: id,
    status: 'online',
    isActive: true,
  }
}

function settings(
  theme: AccountSettings['theme'],
  language: AccountSettings['language'],
): AccountSettings {
  return {
    downloadDir: '/tmp/photos',
    directoryStructure: 'year-month',
    concurrency: 3,
    autoRetry: true,
    maxRetryAttempts: 3,
    resumeDownloads: true,
    rememberLogin: true,
    tlsValidation: true,
    diskSpaceWarning: 10,
    language,
    theme,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('useGlobalPreferences', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-theme')
    window.electronAPI = {
      settings: { get: vi.fn(), update: vi.fn() },
    } as unknown as ElectronAPI
  })

  test('reloads and applies theme and language when the active account changes', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: {} })
    const accountStore = useAccountStore()
    const getSettings = window.electronAPI.settings.get as ReturnType<typeof vi.fn>
    getSettings.mockResolvedValue(settings('forest', 'en-US'))
    accountStore.currentAccount = account('account-1')

    mount(defineComponent({ setup: useGlobalPreferences, template: '<div />' }), {
      global: { plugins: [pinia, i18n] },
    })
    await flushPromises()

    expect(getSettings).toHaveBeenCalledOnce()
    expect(document.documentElement.dataset.theme).toBe('forest')
    expect(i18n.global.locale.value).toBe('en-US')
  })

  test('ignores a stale settings response after a faster account switch', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: {} })
    const accountStore = useAccountStore()
    const first = deferred<AccountSettings>()
    const second = deferred<AccountSettings>()
    const getSettings = window.electronAPI.settings.get as ReturnType<typeof vi.fn>
    getSettings.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    accountStore.currentAccount = account('account-1')

    mount(defineComponent({ setup: useGlobalPreferences, template: '<div />' }), {
      global: { plugins: [pinia, i18n] },
    })
    await nextTick()
    accountStore.currentAccount = account('account-2')
    await nextTick()
    second.resolve(settings('sakura', 'en-US'))
    await flushPromises()
    first.resolve(settings('dark', 'zh-CN'))
    await flushPromises()

    expect(document.documentElement.dataset.theme).toBe('sakura')
    expect(i18n.global.locale.value).toBe('en-US')
  })

  test('returns to system theme when there is no active account', async () => {
    document.documentElement.dataset.theme = 'midnight'
    const pinia = createPinia()
    setActivePinia(pinia)
    const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: {} })

    mount(defineComponent({ setup: useGlobalPreferences, template: '<div />' }), {
      global: { plugins: [pinia, i18n] },
    })
    await flushPromises()

    expect(document.documentElement.dataset.theme).toBeUndefined()
    expect(window.electronAPI.settings.get).not.toHaveBeenCalled()
  })
})
