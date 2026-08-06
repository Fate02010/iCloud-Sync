<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElDatePicker, ElOption, ElSelect } from 'element-plus'
import {
  toTimeFilterValue,
  type TimeFilterMode,
  type TimeFilterValue,
  type TimePickerValue,
} from './time-filter-types'

const props = withDefaults(defineProps<{
  disabled?: boolean
  testIdPrefix: string
  resetKey?: number
}>(), {
  disabled: false,
  resetKey: 0,
})

const emit = defineEmits<{
  change: [value: TimeFilterValue]
}>()

const mode = ref<TimeFilterMode>('all')
const pickerValue = ref<TimePickerValue>(null)

const pickerType = computed<'year' | 'month' | 'daterange'>(() => {
  if (mode.value === 'year') return 'year'
  if (mode.value === 'month') return 'month'
  return 'daterange'
})

const pickerPlaceholder = computed(() => {
  if (mode.value === 'year') return '选择年份'
  if (mode.value === 'month') return '选择月份'
  return '选择日期范围'
})

watch(() => props.resetKey, () => {
  mode.value = 'all'
  pickerValue.value = null
})

function handleModeChange(nextMode: TimeFilterMode): void {
  mode.value = nextMode
  pickerValue.value = null
  if (nextMode === 'all') emit('change', { mode: 'all' })
}

function handlePickerChange(nextValue: TimePickerValue): void {
  pickerValue.value = nextValue
  const value = toTimeFilterValue(mode.value, nextValue)
  if (value.mode !== 'all') emit('change', value)
}
</script>

<template>
  <div class="time-filter-picker">
    <ElSelect
      :model-value="mode"
      :disabled="disabled"
      :data-testid="`${testIdPrefix}-time-mode`"
      class="time-filter-picker__mode"
      @update:model-value="handleModeChange"
    >
      <ElOption label="全部时间" value="all" />
      <ElOption label="按年" value="year" />
      <ElOption label="按月" value="month" />
      <ElOption label="日期范围" value="range" />
    </ElSelect>

    <ElDatePicker
      v-if="mode !== 'all'"
      :key="mode"
      :model-value="pickerValue"
      :type="pickerType"
      :disabled="disabled"
      :placeholder="pickerPlaceholder"
      :start-placeholder="'开始日期'"
      :end-placeholder="'结束日期'"
      value-format="YYYY-MM-DD"
      :data-testid="`${testIdPrefix}-time-picker`"
      class="time-filter-picker__value"
      @update:model-value="handlePickerChange"
    />
  </div>
</template>

<style scoped>
.time-filter-picker {
  display: flex;
  align-items: center;
  gap: 8px;
}

.time-filter-picker__mode {
  width: 118px;
}

.time-filter-picker__value {
  width: 220px;
}
</style>
