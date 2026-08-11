import { describe, test, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import DeleteConfirmModal from '@/components/photo/delete-confirm-modal.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { DeleteResult, ElectronAPI } from '@shared/ipc-types'

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'en-US',
    fallbackLocale: 'zh-CN',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

function makeDeleteResult(): DeleteResult {
  return { total: 2, deleted: 2, failed: 0, errors: [] }
}

function mockElectronAPI(): ElectronAPI {
  return {
    auth: { login: vi.fn(), verify2FA: vi.fn(), logout: vi.fn() },
    account: { list: vi.fn(), switch: vi.fn(), remove: vi.fn() },
    photo: {
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        pageSize: 200,
        totalPages: 1,
      }),
      albums: vi.fn(),
      thumbnail: vi.fn(),
      detail: vi.fn(),
    },
    download: {
      start: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      cancel: vi.fn(),
      retryFailed: vi.fn(),
    },
    sync: { start: vi.fn(), confirm: vi.fn() },
    delete: { execute: vi.fn().mockResolvedValue(makeDeleteResult()) },
    system: {
      selectDirectory: vi.fn(),
      getDiskSpace: vi.fn(),
      getStorageInfo: vi.fn(),
    },
    settings: { get: vi.fn(), update: vi.fn() },
    history: { list: vi.fn(), detail: vi.fn() },
  } as unknown as ElectronAPI
}

interface ModalProps {
  open: boolean
  fileIds: string[]
  count: number
  size: string
}

function mountModal(props: Partial<ModalProps> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(DeleteConfirmModal, {
    props: {
      open: true,
      fileIds: ['p1', 'p2'],
      count: 2,
      size: '25 MB',
      ...props,
    },
    global: {
      plugins: [pinia, makeI18n()],
      stubs: {
        // AppModal 使用 Teleport，在 jsdom 中内容会传送到 body 外；
        // stub 为简单容器以保持内容在 wrapper 内，便于断言与交互。
        AppModal: {
          template: '<div v-if="open"><button data-testid="stub-modal-close" @click="$emit(\'close\')">close</button><slot /></div>',
          props: ['open', 'title'],
          emits: ['close'],
        },
      },
    },
  })
}

describe('DeleteConfirmModal', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = mockElectronAPI()
  })

  test('shows item count and irreversible warning', () => {
    const wrapper = mountModal({ count: 12, size: '156 MB' })
    const text = wrapper.text()
    expect(text).toContain('12')
    expect(text.toLowerCase()).toContain('cannot be undone')
  })

  test('shows local copies not affected message', () => {
    const wrapper = mountModal()
    expect(wrapper.text().toLowerCase()).toContain('local copies')
  })

  test('does not call delete.execute when cancel clicked', async () => {
    const wrapper = mountModal()
    const executeSpy = window.electronAPI.delete.execute as ReturnType<typeof vi.fn>

    await wrapper.get('[data-testid=cancel-delete]').trigger('click')

    expect(executeSpy).not.toHaveBeenCalled()
    expect(wrapper.emitted('cancel')).toBeTruthy()
  })

  test('calls delete.execute and emits confirmed when delete button clicked', async () => {
    const wrapper = mountModal({ fileIds: ['p1', 'p2'] })
    const executeSpy = window.electronAPI.delete.execute as ReturnType<typeof vi.fn>

    await wrapper.get('[data-testid=confirm-delete]').trigger('click')
    await flushPromises()

    expect(executeSpy).toHaveBeenCalledWith(['p1', 'p2'])
    expect(wrapper.emitted('confirmed')).toBeTruthy()
  })

  test('closing while delete is pending does not cancel or duplicate the submitted operation', async () => {
    let resolveDelete!: (result: DeleteResult) => void
    const executeSpy = window.electronAPI.delete.execute as ReturnType<typeof vi.fn>
    executeSpy.mockReturnValueOnce(new Promise(resolve => { resolveDelete = resolve }))
    const wrapper = mountModal({ fileIds: ['p1', 'p2'] })

    await wrapper.get('[data-testid=confirm-delete]').trigger('click')
    await Promise.resolve()
    await wrapper.get('[data-testid="stub-modal-close"]').trigger('click')

    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('confirmed')).toBeUndefined()

    resolveDelete(makeDeleteResult())
    await flushPromises()
    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('confirmed')).toHaveLength(1)
  })
})
