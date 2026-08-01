import { describe, test, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import LoginForm from '@/components/auth/login-form.vue'
import { useAuthStore } from '@/stores/auth-store'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { AuthResult, ElectronAPI } from '@shared/ipc-types'

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'en-US',
    fallbackLocale: 'zh-CN',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

function mockElectronAPI(): ElectronAPI {
  return {
    auth: {
      login: vi.fn(),
      verify2FA: vi.fn(),
      logout: vi.fn(),
    },
    account: { list: vi.fn(), switch: vi.fn(), remove: vi.fn() },
    photo: { list: vi.fn(), albums: vi.fn(), thumbnail: vi.fn(), detail: vi.fn() },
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
    history: { list: vi.fn(), detail: vi.fn() },
  } as unknown as ElectronAPI
}

function mountForm() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(LoginForm, {
    global: { plugins: [pinia, makeI18n()] },
  })
}

async function submitCredentials(wrapper: ReturnType<typeof mountForm>, appleId: string, password: string) {
  if (appleId.length > 0) {
    await wrapper.get('[data-testid=apple-id]').setValue(appleId)
  }
  if (password.length > 0) {
    await wrapper.get('[data-testid=password]').setValue(password)
  }
  await wrapper.get('[data-testid=login-form]').trigger('submit')
  await flushPromises()
}

describe('LoginForm', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = mockElectronAPI()
  })

  test('toggles password visibility without changing the entered value', async () => {
    const wrapper = mountForm()
    const password = wrapper.get('[data-testid="password"]')

    await password.setValue('correct horse battery staple')
    expect(password.attributes('type')).toBe('password')

    await wrapper.get('[data-testid="password-visibility-toggle"]').trigger('click')
    expect(password.attributes('type')).toBe('text')
    expect((password.element as HTMLInputElement).value).toBe('correct horse battery staple')

    await wrapper.get('[data-testid="password-visibility-toggle"]').trigger('click')
    expect(password.attributes('type')).toBe('password')
  })

  test('automatically completes browser authorization after the browser flow succeeds', async () => {
    vi.useFakeTimers()
    try {
      const authorize = vi.fn().mockResolvedValue(undefined)
      const completeAuthorization = vi.fn().mockResolvedValue({
        status: 'authenticated',
        userInfo: { accountId: 'acc-1', appleId: 'a@icloud.com', displayName: 'A' },
      } satisfies AuthResult)
      window.electronAPI.engine = { authorize, completeAuthorization }
      const wrapper = mountForm()

      await wrapper.get('[data-testid="authorize-icloud"]').trigger('click')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(2000)
      await flushPromises()

      expect(authorize).toHaveBeenCalledOnce()
      expect(completeAuthorization).toHaveBeenCalledOnce()
      expect(useAuthStore().status).toBe('authenticated')
    } finally {
      vi.useRealTimers()
    }
  })

  test('allows reopening the browser authorization page while authorization is pending', async () => {
    const authorize = vi.fn().mockResolvedValue(undefined)
    window.electronAPI.engine = { authorize, completeAuthorization: vi.fn() }
    const wrapper = mountForm()

    await wrapper.get('[data-testid="authorize-icloud"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="authorize-icloud"]').trigger('click')
    await flushPromises()

    expect(authorize).toHaveBeenCalledTimes(2)
  })

  test('shows a browser launch error instead of silently hiding it', async () => {
    window.electronAPI.engine = {
      authorize: vi.fn().mockRejectedValue(new Error('Unable to open the local authorization page')),
      completeAuthorization: vi.fn(),
    }
    const wrapper = mountForm()

    await wrapper.get('[data-testid="authorize-icloud"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="error"]').text()).toContain('Unable to open the local authorization page')
  })

  describe('credential validation', () => {
    test('rejects empty Apple ID without calling login', async () => {
      const wrapper = mountForm()
      const loginSpy = window.electronAPI.auth.login as ReturnType<typeof vi.fn>

      await submitCredentials(wrapper, '', 'password')

      expect(loginSpy).not.toHaveBeenCalled()
      expect(wrapper.find('[data-testid=apple-id-error]').exists()).toBe(true)
    })

    test('rejects empty password without calling login', async () => {
      const wrapper = mountForm()
      const loginSpy = window.electronAPI.auth.login as ReturnType<typeof vi.fn>

      await submitCredentials(wrapper, 'a@icloud.com', '')

      expect(loginSpy).not.toHaveBeenCalled()
      expect(wrapper.find('[data-testid=password-error]').exists()).toBe(true)
    })
  })

  describe('two-factor mode', () => {
    test('switches to six-code input after needs_2fa', async () => {
      ;(window.electronAPI.auth.login as ReturnType<typeof vi.fn>).mockResolvedValue({
        status: 'waiting_2fa',
      } satisfies AuthResult)
      const wrapper = mountForm()

      await submitCredentials(wrapper, 'a@icloud.com', 'pw')

      const codeInputs = wrapper.findAll('[data-testid^=code-]')
      expect(codeInputs).toHaveLength(6)
      // credential inputs should be hidden in 2FA mode
      expect(wrapper.find('[data-testid=apple-id]').exists()).toBe(false)
    })

    test('shows 2FA error and remaining attempts from main process', async () => {
      ;(window.electronAPI.auth.login as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        status: 'waiting_2fa',
      } satisfies AuthResult)
      ;(window.electronAPI.auth.verify2FA as ReturnType<typeof vi.fn>).mockResolvedValue({
        status: 'waiting_2fa',
        remainingAttempts: 2,
        error: { code: 'auth:invalid_2fa', message: 'invalid code' },
      } satisfies AuthResult)
      const wrapper = mountForm()

      await submitCredentials(wrapper, 'a@icloud.com', 'pw')

      const inputs = wrapper.findAll('[data-testid^=code-]')
      for (let i = 0; i < 6; i++) {
        await inputs[i].setValue(String(i + 1))
      }
      await wrapper.get('[data-testid=login-form]').trigger('submit')
      await flushPromises()

      const errEl = wrapper.get('[data-testid=error]')
      expect(errEl.text()).toContain('invalid code')
      expect(errEl.text()).toContain('2')
    })

    test('pastes a 6-digit code into the six inputs', async () => {
      ;(window.electronAPI.auth.login as ReturnType<typeof vi.fn>).mockResolvedValue({
        status: 'waiting_2fa',
      } satisfies AuthResult)
      const wrapper = mountForm()

      await submitCredentials(wrapper, 'a@icloud.com', 'pw')

      const firstInput = wrapper.get('[data-testid=code-0]').element as HTMLInputElement
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: {
          getData: (type: string) => (type === 'text/plain' ? '123456' : ''),
        },
      })
      firstInput.dispatchEvent(pasteEvent)
      await flushPromises()

      const inputs = wrapper.findAll('[data-testid^=code-]')
      const values = inputs.map((i) => (i.element as HTMLInputElement).value)
      expect(values).toEqual(['1', '2', '3', '4', '5', '6'])
    })
  })
})
