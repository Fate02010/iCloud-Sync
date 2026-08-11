import { beforeEach, describe, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import SyncView from '@/views/sync-view.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { ElectronAPI, SyncProfile } from '@shared/ipc-types'
import { useAccountStore } from '@/stores/account-store'

function makeI18n() {
  return createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'en-US', messages: { 'zh-CN': zhCN, 'en-US': enUS } })
}

function installApi() {
  const eventListeners = new Map<string, (...args: never[]) => void>()
  const sync = {
    profile: vi.fn(async (): Promise<SyncProfile | null> => null),
    summary: vi.fn(async () => ({ icloudCurrentItems: 3, backedUpCurrentItems: 1, retainedRemoteDeletedItems: 1, pendingItems: 1, failedItems: 0, lastCheckedAt: null })),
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

  test('shows current, backed-up, retained, pending, and failed counts separately', async () => {
    const sync = installApi()
    sync.profile.mockResolvedValue({
      accountId: 'account-1', targetDir: '/target', targetVolumeIdentity: 'volume-a', syncFrequency: 'manual',
      initialSyncCompleted: true, lastSuccessAt: null, createdAt: '', updatedAt: '',
    })
    const wrapper = mount(SyncView, { global: { plugins: [createPinia(), makeI18n()] } })
    await vi.waitFor(() => expect(wrapper.find('[data-testid="backup-summary"]').exists()).toBe(true))

    expect(wrapper.text()).toContain('iCloud 当前项目')
    expect(wrapper.text()).toContain('已备份的当前项目')
    expect(wrapper.text()).toContain('远端已删除、本地保留')
    expect(wrapper.text()).toContain('待同步')
    expect(wrapper.text()).toContain('同步失败')
  })

  test('clears a slow old-account response and keeps the new account summary', async () => {
    const sync = installApi()
    let resolveOldProfile!: (value: SyncProfile | null) => void
    let resolveOldSummary!: (value: unknown) => void
    sync.profile
      .mockImplementationOnce(() => new Promise(resolve => { resolveOldProfile = resolve }))
      .mockResolvedValueOnce({ accountId: 'account-b', targetDir: '/b', targetVolumeIdentity: 'b', syncFrequency: 'manual', initialSyncCompleted: true, lastSuccessAt: null, createdAt: '', updatedAt: '' })
    sync.summary
      .mockImplementationOnce(() => new Promise(resolve => { resolveOldSummary = resolve }) as never)
      .mockResolvedValueOnce({ icloudCurrentItems: 9, backedUpCurrentItems: 8, retainedRemoteDeletedItems: 1, pendingItems: 0, failedItems: 0, lastCheckedAt: null })
    const pinia = createPinia()
    const accounts = useAccountStore(pinia)
    accounts.currentAccount = { id: 'account-a', appleId: 'a@example.invalid', displayName: 'A', status: 'online', isActive: true }
    const wrapper = mount(SyncView, { global: { plugins: [pinia, makeI18n()] } })
    await vi.waitFor(() => expect(sync.profile).toHaveBeenCalledTimes(1))

    accounts.currentAccount = { id: 'account-b', appleId: 'b@example.invalid', displayName: 'B', status: 'online', isActive: true }
    await vi.waitFor(() => expect(sync.profile).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(wrapper.find('[data-testid="backup-summary"]').text()).toContain('9'))
    resolveOldProfile(null)
    resolveOldSummary({ icloudCurrentItems: 1, backedUpCurrentItems: 0, retainedRemoteDeletedItems: 0, pendingItems: 1, failedItems: 0, lastCheckedAt: null })
    await Promise.resolve()

    expect(wrapper.findAll('[data-testid="backup-summary"] strong')[0].text()).toBe('9')
    expect((wrapper.get('input[value="incremental"]').element as HTMLInputElement).checked).toBe(true)
  })
})
