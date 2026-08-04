import { describe, expect, test } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import SyncProgressCard from '@/components/sync/sync-progress-card.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'en-US',
  messages: { 'zh-CN': zhCN, 'en-US': enUS },
})

const run = {
  id: 'run-1', accountId: 'account-1', mode: 'initial' as const, status: 'paused' as const,
  pauseReason: 'target_unavailable' as const, scannedFiles: 2, candidateFiles: 2,
  completedFiles: 1, failedFiles: 0, estimatedBytes: 200, downloadedBytes: 100,
  speed: 10, eta: 10, currentFilename: 'photo.jpg',
}

describe('SyncProgressCard', () => {
  test('shows the pause reason and only offers resume for a paused run', async () => {
    const wrapper = mount(SyncProgressCard, {
      props: { run, state: 'paused' },
      global: { plugins: [i18n] },
    })

    expect(wrapper.text()).toContain('目标磁盘不可用')
    expect(wrapper.findAll('button')).toHaveLength(2)
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('resume')).toHaveLength(1)
  })
})
