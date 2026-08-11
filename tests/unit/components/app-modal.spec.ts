import { afterEach, describe, expect, test } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import AppModal from '@/components/ui/app-modal.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.replaceChildren()
})

function mountModal(): VueWrapper {
  wrapper = mount(AppModal, {
    attachTo: document.body,
    props: { open: true, title: '照片详情' },
    slots: { default: '<button data-testid="inside">内容</button>' },
    global: {
      plugins: [createI18n({
        legacy: false,
        locale: 'zh-CN',
        fallbackLocale: 'en-US',
        messages: { 'zh-CN': zhCN, 'en-US': enUS },
      })],
    },
  })
  return wrapper
}

describe('AppModal', () => {
  test('renders the required title and close button', () => {
    mountModal()

    expect(document.body.querySelector('.app-modal-header')?.textContent).toContain('照片详情')
    expect(document.body.querySelector('[data-testid="modal-close"]')).not.toBeNull()
  })

  test('emits close once from the close button and not from panel bubbling', async () => {
    const modal = mountModal()

    ;(document.body.querySelector('[data-testid="modal-close"]') as HTMLButtonElement).click()
    await nextTick()
    expect(modal.emitted('close')).toHaveLength(1)

    ;(document.body.querySelector('.app-modal-panel') as HTMLElement).click()
    await nextTick()
    expect(modal.emitted('close')).toHaveLength(1)
  })

  test('keeps backdrop click closing behavior', async () => {
    const modal = mountModal()

    ;(document.body.querySelector('.app-modal-backdrop') as HTMLElement).click()
    await nextTick()
    expect(modal.emitted('close')).toHaveLength(1)
  })
})
