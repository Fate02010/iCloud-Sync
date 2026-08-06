<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LocalMediaItem } from '@shared/ipc-types'
import { useThumbnailQueue } from '@/composables/use-thumbnail-queue'

const props = defineProps<{
  item: LocalMediaItem
  accountId: string
  selected: boolean
}>()

const emit = defineEmits<{
  toggle: []
  redownload: []
  clear: []
  'show-in-folder': []
}>()

const { t } = useI18n()
const thumbnailQueue = useThumbnailQueue()
const cardRef = ref<HTMLElement | null>(null)
const visible = ref(false)
const isMissing = computed(() => props.item.localFileStatus === 'missing')
const thumbnailState = computed(() => thumbnailQueue.stateFor(props.accountId, props.item.id).value)
const thumbnailSource = computed(() => thumbnailQueue.sourceFor(props.accountId, props.item.id).value)

function enqueueThumbnail(): void {
  if (!isMissing.value) thumbnailQueue.enqueue(props.accountId, props.item.id, 0)
}

function cancelThumbnail(): void {
  if (!isMissing.value) thumbnailQueue.cancel(props.accountId, props.item.id)
}

function retryThumbnail(): void {
  thumbnailQueue.retry(props.accountId, props.item.id)
}

function handleThumbnailError(): void {
  thumbnailQueue.fail(props.accountId, props.item.id)
}

let observer: IntersectionObserver | null = null

onMounted(() => {
  if (isMissing.value || !cardRef.value || typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver((entries) => {
    visible.value = entries[0]?.isIntersecting ?? false
    if (visible.value) enqueueThumbnail()
    else cancelThumbnail()
  }, { rootMargin: '100% 0px' })
  observer.observe(cardRef.value)
})

watch(
  () => [props.accountId, props.item.id, props.item.localFileStatus] as const,
  ([accountId, itemId, status], [previousAccountId, previousItemId]) => {
    thumbnailQueue.cancel(previousAccountId, previousItemId)
    if (visible.value && status !== 'missing') thumbnailQueue.enqueue(accountId, itemId, 0)
  },
)

onUnmounted(() => {
  observer?.disconnect()
  cancelThumbnail()
})
</script>

<template>
  <article
    ref="cardRef"
    class="local-media-card"
    :class="{ missing: isMissing, selected: props.selected }"
    :aria-busy="!isMissing && (thumbnailState === 'queued' || thumbnailState === 'loading')"
  >
    <img
      v-if="!isMissing && thumbnailState === 'ready' && thumbnailSource"
      class="local-media-card__thumbnail"
      :src="thumbnailSource"
      :alt="props.item.filename"
      @error="handleThumbnailError"
    >
    <div v-else class="local-media-card__placeholder" aria-hidden="true">
      <span v-if="isMissing">{{ t('localMedia.missing') }}</span>
    </div>

    <button
      v-if="!isMissing && thumbnailState === 'failed'"
      type="button"
      class="local-media-card__retry"
      @click="retryThumbnail"
    >{{ t('photos.retry') }}</button>

    <button class="local-media-card__check" :class="{ checked: props.selected }" :aria-label="props.item.filename" @click="emit('toggle')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><polyline points="20 6 9 17 4 12" /></svg>
    </button>

    <span v-if="props.item.fileType === 'video'" class="local-media-card__badge local-media-card__video">▶</span>
    <div class="local-media-card__footer">
      <strong :title="props.item.filename">{{ props.item.filename }}</strong>
      <div v-if="isMissing" class="local-media-card__actions">
        <button type="button" data-testid="local-media-redownload" @click="emit('redownload')">{{ t('localMedia.redownload') }}</button>
        <button type="button" data-testid="local-media-clear-record" @click="emit('clear')">{{ t('localMedia.clearRecord') }}</button>
      </div>
      <button v-else type="button" class="local-media-card__folder" @click="emit('show-in-folder')">{{ t('localMedia.showInFolder') }}</button>
    </div>
  </article>
</template>

<style scoped>
.local-media-card { position: relative; min-width: 0; border-radius: var(--radius-sm); overflow: hidden; background: var(--color-surface); border: 1px solid var(--color-divider); aspect-ratio: 1; }
.local-media-card.selected { outline: 2px solid var(--color-blue); outline-offset: -2px; }
.local-media-card.missing { border-color: color-mix(in srgb, var(--color-red) 40%, var(--color-divider)); }
.local-media-card__thumbnail, .local-media-card__placeholder { width: 100%; height: 100%; display: block; object-fit: cover; }
.local-media-card__placeholder { display: grid; place-items: center; background: var(--color-surface-hover); color: var(--color-text-tertiary); font-size: 12px; }
.local-media-card__check { position: absolute; top: 6px; right: 6px; width: 22px; height: 22px; border: 2px solid rgba(255, 255, 255, .75); border-radius: 50%; background: rgba(0, 0, 0, .2); color: #fff; padding: 0; display: grid; place-items: center; cursor: pointer; opacity: 0; }
.local-media-card:hover .local-media-card__check, .local-media-card__check.checked { opacity: 1; }
.local-media-card__check.checked { background: var(--color-blue); border-color: transparent; }
.local-media-card__check svg { width: 13px; height: 13px; opacity: 0; }.local-media-card__check.checked svg { opacity: 1; }
.local-media-card__badge { position: absolute; right: 6px; bottom: 42px; padding: 2px 6px; border-radius: 4px; background: rgba(0, 0, 0, .56); color: #fff; font-size: 10px; }
.local-media-card__footer { position: absolute; inset: auto 0 0; min-height: 34px; padding: 6px 8px; display: grid; gap: 3px; color: #fff; background: linear-gradient(transparent, rgba(0, 0, 0, .72)); }
.local-media-card__footer strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }.local-media-card__folder, .local-media-card__actions button { width: fit-content; border: 0; padding: 0; color: #fff; background: none; cursor: pointer; font: inherit; font-size: 10px; text-decoration: underline; }
.local-media-card__actions { display: flex; gap: 8px; }.local-media-card__retry { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); border: 0; border-radius: var(--radius-sm); padding: 6px 10px; color: #fff; background: rgba(0, 0, 0, .58); cursor: pointer; font: inherit; font-size: 12px; }
</style>
