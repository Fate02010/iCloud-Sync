import { afterEach, describe, expect, test } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import PhotoDetail from '@/components/photo/photo-detail.vue'
import DownloadConfirmModal from '@/components/download/download-confirm-modal.vue'
import SyncOverwriteConfirmModal from '@/components/sync/sync-overwrite-confirm-modal.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

let wrapper: VueWrapper | null = null

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    fallbackLocale: 'en-US',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

async function clickClose(): Promise<void> {
  ;(document.body.querySelector('[data-testid="modal-close"]') as HTMLButtonElement).click()
  await nextTick()
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.replaceChildren()
})

describe('shared modal caller close behavior', () => {
  test('photo detail closes without starting a download', async () => {
    wrapper = mount(PhotoDetail, {
      attachTo: document.body,
      props: { open: true, photo: null },
      global: { plugins: [makeI18n()] },
    })

    await clickClose()

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('download')).toBeUndefined()
  })

  test('download confirmation closes without confirming or selecting a directory', async () => {
    wrapper = mount(DownloadConfirmModal, {
      attachTo: document.body,
      props: { open: true, fileCount: 2, estimatedSize: 2048, targetDir: '/backup' },
      global: { plugins: [makeI18n()] },
    })

    await clickClose()

    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('confirm')).toBeUndefined()
    expect(wrapper.emitted('selectDirectory')).toBeUndefined()
  })

  test('overwrite confirmation closes without confirming sync', async () => {
    wrapper = mount(SyncOverwriteConfirmModal, {
      attachTo: document.body,
      props: { open: true, estimatedBytes: 2048, targetDir: '/backup' },
      global: { plugins: [makeI18n()] },
    })

    await clickClose()

    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })
})
