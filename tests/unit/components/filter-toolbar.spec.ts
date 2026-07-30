import { describe, test, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import FilterToolbar, { type FilterState } from '@/components/photo/filter-toolbar.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { Album } from '@shared/ipc-types'

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'en-US',
    fallbackLocale: 'zh-CN',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

function makeAlbums(): Album[] {
  return [
    { id: 'alb1', remoteId: 'r1', name: 'Travel', photoCount: 100, source: 'user' },
    { id: 'alb2', remoteId: 'r2', name: 'Family', photoCount: 50, source: 'user' },
  ]
}

interface ToolbarProps {
  albums: Album[]
  selectedCount: number
  downloadDisabled: boolean
}

function mountToolbar(props: Partial<ToolbarProps> = {}) {
  return mount(FilterToolbar, {
    props: {
      albums: makeAlbums(),
      selectedCount: 0,
      downloadDisabled: true,
      ...props,
    },
    global: { plugins: [makeI18n()] },
  })
}

describe('FilterToolbar', () => {
  test('emits apply with date range filter', async () => {
    const wrapper = mountToolbar()
    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    await wrapper.get('[data-testid=time-tab-range]').trigger('click')
    await wrapper.get('[data-testid=date-from]').setValue('2025-01-01')
    await wrapper.get('[data-testid=date-to]').setValue('2025-12-31')
    await wrapper.get('[data-testid=apply-filter]').trigger('click')
    const applyEvent = wrapper.emitted('apply')
    expect(applyEvent).toBeTruthy()
    expect(applyEvent![0][0]).toEqual({ dateFrom: '2025-01-01', dateTo: '2025-12-31' })
  })

  test('emits apply with year and month from month tab', async () => {
    const wrapper = mountToolbar()
    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    await wrapper.get('[data-testid=time-tab-month]').trigger('click')
    // 默认 pickerYear 为当前年；点一次上一年，得到 currentYear - 1
    await wrapper.get('[data-testid=picker-year-prev]').trigger('click')
    await wrapper.get('[data-testid=month-cell-3]').trigger('click')
    await wrapper.get('[data-testid=apply-filter]').trigger('click')
    const filter = wrapper.emitted('apply')![0][0] as FilterState
    const expectedYear = new Date().getFullYear() - 1
    expect(filter).toEqual({ year: expectedYear, month: 3 })
  })

  test('emits apply with year only from year tab', async () => {
    const wrapper = mountToolbar()
    const targetYear = new Date().getFullYear() - 1
    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    await wrapper.get(`[data-testid=year-cell-${targetYear}]`).trigger('click')
    await wrapper.get('[data-testid=apply-filter]').trigger('click')
    const filter = wrapper.emitted('apply')![0][0] as FilterState
    expect(filter).toEqual({ year: targetYear })
  })

  test('emits apply with type=photo when Photos chip toggled', async () => {
    const wrapper = mountToolbar()
    await wrapper.get('[data-testid=type-photo]').trigger('click')
    await wrapper.get('[data-testid=apply-filter]').trigger('click')
    const filter = wrapper.emitted('apply')![0][0] as FilterState
    expect(filter.type).toBe('photo')
  })

  test('emits apply with type=video when Videos chip toggled', async () => {
    const wrapper = mountToolbar()
    await wrapper.get('[data-testid=type-video]').trigger('click')
    await wrapper.get('[data-testid=apply-filter]').trigger('click')
    const filter = wrapper.emitted('apply')![0][0] as FilterState
    expect(filter.type).toBe('video')
  })

  test('emits apply with albumId when album selected', async () => {
    const wrapper = mountToolbar()
    await wrapper.get('[data-testid=album-select]').setValue('alb1')
    await wrapper.get('[data-testid=apply-filter]').trigger('click')
    const filter = wrapper.emitted('apply')![0][0] as FilterState
    expect(filter.albumId).toBe('alb1')
  })

  test('combines multiple filters with AND logic on apply', async () => {
    const wrapper = mountToolbar()
    const targetYear = new Date().getFullYear() - 1
    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    await wrapper.get(`[data-testid=year-cell-${targetYear}]`).trigger('click')
    await wrapper.get('[data-testid=type-photo]').trigger('click')
    await wrapper.get('[data-testid=album-select]').setValue('alb1')
    await wrapper.get('[data-testid=apply-filter]').trigger('click')
    const filter = wrapper.emitted('apply')![0][0] as FilterState
    expect(filter).toEqual({
      year: targetYear,
      type: 'photo',
      albumId: 'alb1',
    })
  })

  test('closes time dropdown after apply', async () => {
    const wrapper = mountToolbar()
    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    expect(wrapper.find('[data-testid=time-dropdown]').exists()).toBe(true)
    await wrapper.get('[data-testid=apply-filter]').trigger('click')
    expect(wrapper.find('[data-testid=time-dropdown]').exists()).toBe(false)
  })

  test('disables download button when downloadDisabled prop is true', () => {
    const wrapper = mountToolbar({ downloadDisabled: true })
    const btn = wrapper.get('[data-testid=download]').element as HTMLButtonElement
    expect(btn.disabled).toBe(true)
  })

  test('enables download button when downloadDisabled prop is false', () => {
    const wrapper = mountToolbar({ downloadDisabled: false })
    const btn = wrapper.get('[data-testid=download]').element as HTMLButtonElement
    expect(btn.disabled).toBe(false)
  })

  test('emits select-all when Select All button clicked', async () => {
    const wrapper = mountToolbar()
    await wrapper.get('[data-testid=select-all]').trigger('click')
    expect(wrapper.emitted('select-all')).toBeTruthy()
  })

  test('emits download when Download button clicked and not disabled', async () => {
    const wrapper = mountToolbar({ downloadDisabled: false })
    await wrapper.get('[data-testid=download]').trigger('click')
    expect(wrapper.emitted('download')).toBeTruthy()
  })
})
