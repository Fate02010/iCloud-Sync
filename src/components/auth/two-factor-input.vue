<script setup lang="ts">
import { ref, computed, nextTick } from 'vue'

const props = defineProps<{
  /** 是否在错误状态（红色边框）。 */
  error?: boolean
}>()

const emit = defineEmits<{
  /** 六位验证码完整时触发。 */
  complete: [code: string]
  /** 任意输入变化时触发，便于父组件清错。 */
  change: [code: string]
}>()

const LENGTH = 6
const digits = ref<string[]>(Array(LENGTH).fill(''))
const inputs = ref<HTMLInputElement[]>([])

const code = computed(() => digits.value.join(''))
const isComplete = computed(() => code.value.length === LENGTH)

function setDigit(index: number, value: string): void {
  const cleaned = value.replace(/\D/g, '')
  digits.value[index] = cleaned.slice(-1)
  emit('change', code.value)
  if (isComplete.value) {
    emit('complete', code.value)
  }
}

async function onInput(event: Event, index: number): Promise<void> {
  const target = event.target as HTMLInputElement
  const value = target.value
  // 处理浏览器自动填充或 IME 多字符输入
  if (value.length > 1) {
    const cleaned = value.replace(/\D/g, '').slice(0, LENGTH)
    for (let i = 0; i < LENGTH; i++) {
      digits.value[i] = cleaned[i] ?? ''
    }
    emit('change', code.value)
    if (isComplete.value) {
      emit('complete', code.value)
    }
    const focusIdx = Math.min(cleaned.length, LENGTH - 1)
    await nextTick()
    inputs.value[focusIdx]?.focus()
    return
  }
  setDigit(index, value)
  if (value && index < LENGTH - 1) {
    await nextTick()
    inputs.value[index + 1]?.focus()
  }
}

async function onKeydown(event: KeyboardEvent, index: number): Promise<void> {
  if (event.key === 'Backspace' && !digits.value[index] && index > 0) {
    event.preventDefault()
    digits.value[index - 1] = ''
    emit('change', code.value)
    await nextTick()
    inputs.value[index - 1]?.focus()
  }
}

async function onPaste(event: ClipboardEvent, startIndex: number): Promise<void> {
  event.preventDefault()
  const pasted = event.clipboardData?.getData('text/plain') ?? ''
  const cleaned = pasted.replace(/\D/g, '').slice(0, LENGTH - startIndex)
  if (!cleaned) return
  for (let i = 0; i < cleaned.length; i++) {
    digits.value[startIndex + i] = cleaned[i]
  }
  emit('change', code.value)
  if (isComplete.value) {
    emit('complete', code.value)
  }
  const focusIdx = Math.min(startIndex + cleaned.length, LENGTH - 1)
  await nextTick()
  inputs.value[focusIdx]?.focus()
}

function clear(): void {
  digits.value = Array(LENGTH).fill('')
  emit('change', code.value)
}

defineExpose({ clear, code })
</script>

<template>
  <div class="two-factor-input" :class="{ error: props.error }">
    <input
      v-for="(_, index) in digits"
      :key="index"
      :ref="(el) => { if (el) inputs[index] = el as HTMLInputElement }"
      :data-testid="`code-${index}`"
      :value="digits[index]"
      type="text"
      inputmode="numeric"
      maxlength="1"
      :aria-label="`Digit ${index + 1}`"
      @input="(e) => onInput(e, index)"
      @keydown="(e) => onKeydown(e, index)"
      @paste="(e) => onPaste(e, index)"
    />
  </div>
</template>

<style scoped>
.two-factor-input {
  display: flex;
  gap: 10px;
  justify-content: center;
}

.two-factor-input input {
  width: 46px;
  height: 56px;
  text-align: center;
  font-size: 22px;
  font-weight: 600;
  font-family: inherit;
  color: var(--color-text-primary);
  background: var(--color-overlay);
  border: 1.5px solid transparent;
  border-radius: var(--radius-md);
  outline: none;
  caret-color: var(--color-blue);
  transition: border-color 0.2s, box-shadow 0.2s;
}

.two-factor-input input:focus {
  border-color: var(--color-blue);
  box-shadow: 0 0 0 3px rgba(0, 122, 255, 0.12);
}

.two-factor-input input.filled {
  border-color: var(--color-blue);
  background: var(--color-blue-soft);
}

.two-factor-input.error input {
  border-color: var(--color-red);
}
</style>
