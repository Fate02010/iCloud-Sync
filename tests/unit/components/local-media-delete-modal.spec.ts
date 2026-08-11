import { describe, expect, test } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import LocalMediaDeleteModal from '@/components/local-media/local-media-delete-modal.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { LocalMediaItem } from '@shared/ipc-types'

const item: LocalMediaItem = {
  id: 'photo-1', remoteId: 'remote-1', filename: 'photo.jpg', fileType: 'photo', mimeType: 'image/jpeg',
  fileSize: 1024, width: 1, height: 1, takenAt: '2025-01-01', downloaded: true,
  localPath: '/managed/photo.jpg', localFileStatus: 'available', localCheckedAt: null,
}

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    fallbackLocale: 'en-US',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

function mountModal() {
  return mount(LocalMediaDeleteModal, {
    props: { open: true, items: [item], capability: { canDeleteCloud: true } },
    global: { plugins: [makeI18n()] },
  })
}

describe('LocalMediaDeleteModal', () => {
  test('默认只允许本地删除', () => {
    const wrapper = mountModal()
    expect(wrapper.get('[data-testid="confirm-delete"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-testid="delete-cloud-toggle"]').element).not.toHaveProperty('checked', true)
  })

  test('云端删除必须精确输入 DELETE 才能提交', async () => {
    const wrapper = mountModal()
    await wrapper.get('[data-testid="delete-cloud-toggle"]').setValue(true)
    await wrapper.get('[data-testid="cloud-delete-confirmation"]').setValue('delete')
    expect(wrapper.get('[data-testid="confirm-delete"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="cloud-delete-confirmation"]').setValue('DELETE')
    expect(wrapper.get('[data-testid="confirm-delete"]').attributes('disabled')).toBeUndefined()
  })

  test('能力不支持时禁用云端删除开关', () => {
    const wrapper = mount(LocalMediaDeleteModal, {
      props: { open: true, items: [item], capability: { canDeleteCloud: false, reason: 'not verified' } },
      global: { plugins: [makeI18n()] },
    })
    expect(wrapper.get('[data-testid="delete-cloud-toggle"]').attributes('disabled')).toBeDefined()
  })

  test('使用公共关闭按钮并只映射一次取消事件', async () => {
    const wrapper = mountModal()
    const close = wrapper.get('[data-testid="modal-close"]')

    expect(close.attributes('aria-label')).toBe('关闭')
    await close.trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })

  test('删除控件忙碌时仍允许关闭', async () => {
    const wrapper = mount(LocalMediaDeleteModal, {
      props: { open: true, items: [item], capability: { canDeleteCloud: true }, busy: true },
      global: { plugins: [makeI18n()] },
    })

    expect(wrapper.get('[data-testid="confirm-delete"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="modal-close"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="modal-close"]').trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })
})
