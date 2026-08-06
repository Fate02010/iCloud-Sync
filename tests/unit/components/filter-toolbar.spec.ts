import { describe, test, expect } from 'vitest'
import { defineComponent } from 'vue'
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
    global: {
      plugins: [makeI18n()],
      stubs: {
        TimeFilterPicker: defineComponent({
          emits: ['change'],
          template: '<button data-testid="photo-time-filter" @click="$emit(\'change\', { mode: \'year\', year: 2025, dateFrom: \'2025-01-01\', dateTo: \'2026-01-01\' })" />',
        }),
      },
    },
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

  test('applies the time range emitted by the unified picker', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('[data-testid=photo-time-filter]').trigger('click')

    expect(latestFilter(wrapper)).toEqual({
      year: 2025,
    })
  })

  test('reset clears applied filters immediately', async () => {
    const wrapper = mountToolbar()

    await wrapper.get('[data-testid=type-photo]').trigger('click')
    await wrapper.get('[data-testid=filter-reset]').trigger('click')

    expect(latestFilter(wrapper)).toEqual({})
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
