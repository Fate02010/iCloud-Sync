import { describe, expect, test } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import SyncPreparationCard from '@/components/sync/sync-preparation-card.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'en-US',
  messages: { 'zh-CN': zhCN, 'en-US': enUS },
})

const preparation = {
  runId: 'run-1', mode: 'initial' as const, status: 'awaiting_confirmation' as const,
  scannedFiles: 3, candidateFiles: 3, candidatePhotos: 2, candidateVideos: 1,
  estimatedBytes: 1024, targetFreeBytes: 2048, reserveBytes: 100, overwriteExtraBytes: 0,
}

describe('SyncPreparationCard', () => {
  test('shows counts, size, target and exposes an explicit confirmation action', async () => {
    const wrapper = mount(SyncPreparationCard, {
      props: {
        preparation,
        targetDir: '/Volumes/backup',
        targetFreeBytes: 2048,
        primaryLabel: '同步全部 iCloud',
      },
      global: { plugins: [i18n] },
    })

    expect(wrapper.get('[data-testid="sync-confirm-summary"]').text()).toContain('3')
    expect(wrapper.text()).toContain('/Volumes/backup')
    await wrapper.get('[data-testid="sync-confirm"]').trigger('click')
    expect(wrapper.emitted('confirm')).toHaveLength(1)
  })
})
