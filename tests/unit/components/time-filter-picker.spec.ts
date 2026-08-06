import { defineComponent } from 'vue'
import { describe, expect, test } from 'vitest'
import { mount } from '@vue/test-utils'
import TimeFilterPicker from '@/components/filters/time-filter-picker.vue'

const ElSelectStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  template: '<select v-bind="$attrs" :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><slot /></select>',
})

const ElOptionStub = defineComponent({
  template: '<option v-bind="$attrs"><slot /></option>',
})

const ElDatePickerStub = defineComponent({
  props: { modelValue: [String, Array], type: String },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    function updateValue(event: Event): void {
      const value = (event.target as HTMLInputElement).value
      emit('update:modelValue', props.type === 'daterange' ? value.split(',') : value)
    }

    return { updateValue }
  },
  template: '<input v-bind="$attrs" :value="Array.isArray(modelValue) ? modelValue.join(\',\') : modelValue" @change="updateValue" />',
})

function mountPicker() {
  return mount(TimeFilterPicker, {
    props: { testIdPrefix: 'photo' },
    global: {
      stubs: {
        ElSelect: ElSelectStub,
        ElOption: ElOptionStub,
        ElDatePicker: ElDatePickerStub,
      },
    },
  })
}

describe('TimeFilterPicker', () => {
  test('默认显示全部时间，选择年份后仅在值完整时发出年度范围', async () => {
    const wrapper = mountPicker()

    expect((wrapper.get('[data-testid=photo-time-mode]').element as HTMLSelectElement).value).toBe('all')
    await wrapper.get('[data-testid=photo-time-mode]').setValue('year')
    expect(wrapper.emitted('change')).toBeFalsy()

    await wrapper.get('[data-testid=photo-time-picker]').setValue('2025')
    expect(wrapper.emitted('change')).toEqual([[{
      mode: 'year',
      year: 2025,
      dateFrom: '2025-01-01',
      dateTo: '2026-01-01',
    }]])
  })

  test('选择日期范围时将结束日转换为排他边界', async () => {
    const wrapper = mountPicker()

    await wrapper.get('[data-testid=photo-time-mode]').setValue('range')
    await wrapper.get('[data-testid=photo-time-picker]').setValue('2025-02-01,2025-02-28')

    expect(wrapper.emitted('change')).toEqual([[{
      mode: 'range',
      dateFrom: '2025-02-01',
      dateTo: '2025-03-01',
    }]])
  })

  test('重置标记变化后清除已选时间', async () => {
    const wrapper = mountPicker()

    await wrapper.get('[data-testid=photo-time-mode]').setValue('year')
    await wrapper.setProps({ resetKey: 1 })

    expect((wrapper.get('[data-testid=photo-time-mode]').element as HTMLSelectElement).value).toBe('all')
    expect(wrapper.find('[data-testid=photo-time-picker]').exists()).toBe(false)
  })
})
