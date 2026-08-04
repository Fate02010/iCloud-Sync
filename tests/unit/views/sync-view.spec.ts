import { beforeEach, describe, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import SyncView from '@/views/sync-view.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { ElectronAPI } from '@shared/ipc-types'

function makeI18n() {
  return createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'en-US', messages: { 'zh-CN': zhCN, 'en-US': enUS } })
}

function installApi() {
  const eventListeners = new Map<string, (...args: never[]) => void>()
  const sync = {
    profile: vi.fn(async () => null),
    configureTarget: vi.fn(async (targetDir: string) => ({
      accountId: 'account-1', targetDir, targetVolumeIdentity: 'volume-a', syncFrequency: 'manual' as const,
      initialSyncCompleted: false, lastSuccessAt: null, createdAt: '', updatedAt: '',
    })),
    setFrequency: vi.fn(),
    getFrequency: vi.fn(async () => 'manual' as const),
    prepare: vi.fn(),
    confirm: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    cancel: vi.fn(),
    retryFailed: vi.fn(),
    status: vi.fn(),
  }
  Object.assign(window, {
    electronAPI: {
      system: { selectDirectory: vi.fn(async () => '/target') },
      sync,
    } as unknown as ElectronAPI,
    electronEvents: {
      on: vi.fn((channel: string, callback: (...args: never[]) => void) => {
        eventListeners.set(channel, callback)
        return () => eventListeners.delete(channel)
      }),
    },
  })
  return sync
}

describe('SyncView', () => {
  beforeEach(() => {
    installApi()
  })

  test('shows target setup instead of starting a cloud scan automatically', async () => {
    const sync = installApi()
    const wrapper = mount(SyncView, { global: { plugins: [createPinia(), makeI18n()] } })
    await vi.waitFor(() => expect(sync.profile).toHaveBeenCalled())

    expect(wrapper.find('[data-testid="sync-needs-target"]').exists()).toBe(true)
    expect(sync.prepare).not.toHaveBeenCalled()
  })
})
