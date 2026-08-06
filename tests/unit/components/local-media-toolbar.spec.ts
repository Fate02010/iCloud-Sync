import { defineComponent } from 'vue'
import { describe, expect, test } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import LocalMediaToolbar from '@/components/local-media/local-media-toolbar.vue'
import zhCN from '@/locales/zh-CN.json'

function mountToolbar() {
  return mount(LocalMediaToolbar, {
    props: { filters: { page: 1, pageSize: 50, status: 'all', type: 'all' }, selectedCount: 0, total: 0, busy: false },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } })],
      stubs: {
        TimeFilterPicker: defineComponent({
          emits: ['change'],
          template: '<button data-testid="local-time-filter" @click="$emit(\'change\', { mode: \'range\', dateFrom: \'2025-01-01\', dateTo: \'2026-01-01\' })" />',
        }),
      },
    },
  })
}

describe('LocalMediaToolbar', () => {
  test('将统一时间选择器的日期范围透传给本地媒体库', async () => {
    const wrapper = mountToolbar()
    await wrapper.get('[data-testid=local-time-filter]').trigger('click')

    expect(wrapper.emitted('date-range')).toEqual([['2025-01-01', '2026-01-01']])
  })
})
