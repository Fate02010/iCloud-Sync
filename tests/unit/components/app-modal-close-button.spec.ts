import { describe, expect, test } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import AppModalCloseButton from '@/components/ui/app-modal-close-button.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

function mountButton() {
  return mount(AppModalCloseButton, {
    attachTo: document.body,
    global: {
      plugins: [createI18n({
        legacy: false,
        locale: 'zh-CN',
        fallbackLocale: 'en-US',
        messages: { 'zh-CN': zhCN, 'en-US': enUS },
      })],
    },
  })
}

describe('AppModalCloseButton', () => {
  test('renders a localized native button with a decorative icon', () => {
    const wrapper = mountButton()
    const button = wrapper.get('[data-testid="modal-close"]')

    expect(button.element.tagName).toBe('BUTTON')
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('aria-label')).toBe('关闭')
    expect(button.get('svg').attributes('aria-hidden')).toBe('true')
    wrapper.unmount()
  })

  test('is keyboard focusable and emits close once', async () => {
    const wrapper = mountButton()
    const button = wrapper.get<HTMLButtonElement>('[data-testid="modal-close"]')

    button.element.focus()
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })
})
