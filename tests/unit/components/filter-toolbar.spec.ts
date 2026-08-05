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
  loading: boolean
}

function mountToolbar(props: Partial<ToolbarProps> = {}) {
  return mount(FilterToolbar, {
    props: {
      albums: makeAlbums(),
      selectedCount: 0,
      downloadDisabled: true,
      loading: false,
      ...props,
    },
    global: { plugins: [makeI18n()] },
  })
}

function latestFilter(wrapper: ReturnType<typeof mountToolbar>): FilterState {
  const events = wrapper.emitted('apply')
  expect(events).toBeTruthy()
  return events!.at(-1)![0] as FilterState
}

describe('FilterToolbar', () => {
  test('applies the selected media type immediately', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('[data-testid=type-photo]').trigger('click')

    expect(latestFilter(wrapper)).toEqual({ type: 'photo' })
    expect(wrapper.find('[data-testid=apply-filter]').exists()).toBe(false)
  })

  test('applies the selected album immediately', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('[data-testid=album-select]').setValue('alb1')

    expect(latestFilter(wrapper)).toEqual({ albumId: 'alb1' })
  })

  test('applies a selected year and closes the time menu', async () => {
    const wrapper = mountToolbar()
    const targetYear = new Date().getFullYear() - 1

    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    await wrapper.get(`[data-testid=year-cell-${targetYear}]`).trigger('click')

    expect(latestFilter(wrapper)).toEqual({ year: targetYear })
    expect(wrapper.find('[data-testid=time-dropdown]').exists()).toBe(false)
  })

  test('applies a selected month and closes the time menu', async () => {
    const wrapper = mountToolbar()
    const expectedYear = new Date().getFullYear() - 1

    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    await wrapper.get('[data-testid=time-tab-month]').trigger('click')
    await wrapper.get('[data-testid=picker-year-prev]').trigger('click')
    await wrapper.get('[data-testid=month-cell-3]').trigger('click')

    expect(latestFilter(wrapper)).toEqual({ year: expectedYear, month: 3 })
    expect(wrapper.find('[data-testid=time-dropdown]').exists()).toBe(false)
  })

  test('applies a quick date range immediately and closes the time menu', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    await wrapper.get('[data-testid=time-tab-range]').trigger('click')
    await wrapper.get('[data-testid=quick-range-7]').trigger('click')

    expect(latestFilter(wrapper)).toMatchObject({
      dateFrom: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      dateTo: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    })
    expect(wrapper.find('[data-testid=time-dropdown]').exists()).toBe(false)
  })

  test('waits for an explicit range action before applying custom dates', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    await wrapper.get('[data-testid=time-tab-range]').trigger('click')
    await wrapper.get('[data-testid=date-from]').setValue('2025-01-01')
    await wrapper.get('[data-testid=date-to]').setValue('2025-12-31')

    expect(wrapper.emitted('apply')).toBeFalsy()
    await wrapper.get('[data-testid=apply-date-range]').trigger('click')

    expect(latestFilter(wrapper)).toEqual({ dateFrom: '2025-01-01', dateTo: '2025-12-31' })
    expect(wrapper.find('[data-testid=time-dropdown]').exists()).toBe(false)
  })

  test('closes the time menu when clicking outside', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid=time-dropdown]').exists()).toBe(false)
  })

  test('closes the time menu when Escape is pressed', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid=time-dropdown]').exists()).toBe(false)
  })

  test('reset clears applied filters immediately', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('[data-testid=type-photo]').trigger('click')
    await wrapper.get('[data-testid=time-filter-chip]').trigger('click')
    await wrapper.get('[data-testid=filter-reset]').trigger('click')

    expect(latestFilter(wrapper)).toEqual({})
    expect(wrapper.find('[data-testid=time-dropdown]').exists()).toBe(false)
  })

  test('disables download button when downloadDisabled prop is true', () => {
    const wrapper = mountToolbar({ downloadDisabled: true })
    const button = wrapper.get('[data-testid=download]').element as HTMLButtonElement

    expect(button.disabled).toBe(true)
  })

  test('emits select-all when Select All is clicked', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('[data-testid=select-all]').trigger('click')

    expect(wrapper.emitted('select-all')).toBeTruthy()
  })

  test('emits refresh unless a cloud request is already loading', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('[data-testid=refresh-photos]').trigger('click')

    expect(wrapper.emitted('refresh')).toBeTruthy()
    await wrapper.setProps({ loading: true })
    expect((wrapper.get('[data-testid=refresh-photos]').element as HTMLButtonElement).disabled).toBe(true)
  })
})
