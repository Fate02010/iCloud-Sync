import { describe, expect, test } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import SyncOverwriteConfirmModal from '@/components/sync/sync-overwrite-confirm-modal.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'en-US',
  messages: { 'zh-CN': zhCN, 'en-US': enUS },
})

describe('SyncOverwriteConfirmModal', () => {
  test('requires a separate acknowledgement before confirming overwrite', async () => {
    const wrapper = mount(SyncOverwriteConfirmModal, {
      props: { open: true, estimatedBytes: 1024, targetDir: '/backup' },
      global: {
        plugins: [i18n],
        stubs: { AppModal: { props: ['open', 'title'], template: '<div v-if="open"><slot /></div>' } },
      },
    })

    const confirm = wrapper.get('[data-testid="sync-overwrite-confirm"]')
    expect(confirm.attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="sync-overwrite-acknowledgement"]').setValue(true)
    expect(confirm.attributes('disabled')).toBeUndefined()
    await confirm.trigger('click')
    expect(wrapper.emitted('confirm')).toHaveLength(1)
  })
})
