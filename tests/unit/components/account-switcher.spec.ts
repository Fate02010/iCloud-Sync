import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import AccountSwitcher from '@/components/account/account-switcher.vue'
import { useAccountStore } from '@/stores/account-store'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { ElectronAPI } from '@shared/ipc-types'

let wrapper: VueWrapper | null = null

describe('AccountSwitcher modal close', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = {
      account: { list: vi.fn(), switch: vi.fn(), remove: vi.fn() },
    } as unknown as ElectronAPI
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.replaceChildren()
  })

  test('closes removal confirmation without removing the account', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useAccountStore()
    store.accounts = [{
      id: 'account-1',
      appleId: 'tester@example.invalid',
      displayName: 'Tester',
      status: 'online',
      isActive: true,
    }]
    wrapper = mount(AccountSwitcher, {
      attachTo: document.body,
      global: {
        plugins: [
          pinia,
          createI18n({
            legacy: false,
            locale: 'zh-CN',
            fallbackLocale: 'en-US',
            messages: { 'zh-CN': zhCN, 'en-US': enUS },
          }),
        ],
      },
    })

    await wrapper.get('.remove-btn').trigger('click')
    ;(document.body.querySelector('[data-testid="modal-close"]') as HTMLButtonElement).click()
    await nextTick()

    expect(window.electronAPI.account.remove).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-testid="modal-close"]')).toBeNull()
  })
})
