import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import AppSidebar from '@/components/ui/app-sidebar.vue'
import { createAppRouter, isAuthenticated } from '@/router'
import { useAccountStore } from '@/stores/account-store'
import { useAuthStore } from '@/stores/auth-store'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    fallbackLocale: 'en-US',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

describe('AppSidebar', () => {
  beforeEach(() => {
    isAuthenticated.value = true
    Object.assign(window, {
      electronAPI: {
        auth: { logout: vi.fn(async () => undefined) },
      },
    })
  })

  afterEach(() => {
    isAuthenticated.value = false
  })

  test('signs out the active account and returns to login', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const accountStore = useAccountStore()
    accountStore.currentAccount = {
      id: 'account-1', appleId: 'test@example.com', displayName: 'Test', status: 'online', isActive: true,
    }
    const authStore = useAuthStore()
    authStore.status = 'authenticated'
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()
    const wrapper = mount(AppSidebar, { global: { plugins: [pinia, router, makeI18n()] } })

    await wrapper.get('[data-testid="sign-out"]').trigger('click')

    await vi.waitFor(() => {
      expect(window.electronAPI.auth.logout).toHaveBeenCalledWith('account-1')
      expect(authStore.status).toBe('not_authenticated')
      expect(accountStore.currentAccount).toBeNull()
      expect(isAuthenticated.value).toBe(false)
      expect(router.currentRoute.value.name).toBe('login')
    })
  })

  test('shows the sync center link for an authenticated account', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const accountStore = useAccountStore()
    accountStore.currentAccount = {
      id: 'account-1', appleId: 'test@example.com', displayName: 'Test', status: 'online', isActive: true,
    }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()
    const wrapper = mount(AppSidebar, { global: { plugins: [pinia, router, makeI18n()] } })

    expect(wrapper.findAll('a').some(link => link.text().includes('同步中心'))).toBe(true)
  })

  test('shows the local media library under tools', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const accountStore = useAccountStore()
    accountStore.currentAccount = {
      id: 'account-1', appleId: 'test@example.com', displayName: 'Test', status: 'online', isActive: true,
    }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()
    const wrapper = mount(AppSidebar, { global: { plugins: [pinia, router, makeI18n()] } })

    const link = wrapper.findAll('a').find(candidate => candidate.attributes('href')?.includes('local-media'))
    expect(link).toBeDefined()
    expect(link?.text()).toContain('本地媒体库')
  })

  test('renders a semantic icon for every visible navigation action', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useAccountStore().currentAccount = {
      id: 'account-1',
      appleId: 'test@example.com',
      displayName: 'Test',
      status: 'online',
      isActive: true,
    }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()
    const wrapper = mount(AppSidebar, {
      global: { plugins: [pinia, router, makeI18n()] },
    })

    expect(wrapper.find('[data-testid="app-mark"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-nav-icon]')
      .filter((icon) => icon.isVisible())
      .map((icon) => icon.attributes('data-nav-icon')))
      .toEqual([
        'photos',
        'albums',
        'sync',
        'downloads',
        'local-media',
        'icloud',
        'history',
        'settings',
        'logout',
      ])
  })
})
