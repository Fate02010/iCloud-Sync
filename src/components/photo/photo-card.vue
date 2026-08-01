<script setup lang="ts">
/**
 * PhotoCard：照片网格中的单个卡片。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §3.2）：
 * - 点击卡片主体打开详情；点击勾选按钮切换选择。
 * - 进入可见区后按队列请求 256px 云端缩略图，骨架屏完成后切换为图片。
 * - 视频卡片右下角显示播放图标徽章；已下载显示已下载徽章。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PhotoMetadata } from '@shared/ipc-types'
import { useThumbnailQueue } from '@/composables/use-thumbnail-queue'

const props = defineProps<{
  photo: PhotoMetadata
  accountId: string
  selected: boolean
}>()

defineEmits<{
  'toggle-select': []
  open: []
}>()

const { t } = useI18n()
const thumbnailQueue = useThumbnailQueue()
const cardRef = ref<HTMLElement | null>(null)
const isVisible = ref(false)
const thumbnailState = computed(() => thumbnailQueue.stateFor(props.accountId, props.photo.id).value)
const thumbnailSource = computed(() => thumbnailQueue.sourceFor(props.accountId, props.photo.id).value)

function enqueueThumbnail(): void {
  thumbnailQueue.enqueue(props.accountId, props.photo.id, 0)
}

function retryThumbnail(): void {
  thumbnailQueue.retry(props.accountId, props.photo.id)
}

function handleThumbnailError(): void {
  thumbnailQueue.fail(props.accountId, props.photo.id)
}

let observer: IntersectionObserver | null = null

onMounted(() => {
  if (!cardRef.value || typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver((entries) => {
    const entry = entries[0]
    isVisible.value = entry?.isIntersecting ?? false
    if (isVisible.value) enqueueThumbnail()
    else thumbnailQueue.cancel(props.accountId, props.photo.id)
  }, { rootMargin: '100% 0px' })
  observer.observe(cardRef.value)
})

watch(
  () => [props.accountId, props.photo.id] as const,
  ([accountId, photoId], [previousAccountId, previousPhotoId]) => {
    thumbnailQueue.cancel(previousAccountId, previousPhotoId)
    if (isVisible.value) thumbnailQueue.enqueue(accountId, photoId, 0)
  },
)

onUnmounted(() => {
  observer?.disconnect()
  thumbnailQueue.cancel(props.accountId, props.photo.id)
})
</script>

<template>
  <div
    ref="cardRef"
    class="photo-card"
    :class="{ selected: props.selected }"
    @click="$emit('open')"
  >
    <img
      v-if="thumbnailState === 'ready' && thumbnailSource"
      class="thumb"
      :src="thumbnailSource"
      :alt="props.photo.filename"
      @error="handleThumbnailError"
    >
    <div v-else class="thumb skeleton" aria-hidden="true"></div>

    <button
      v-if="thumbnailState === 'failed'"
      class="thumbnail-retry"
      type="button"
      @click.stop="retryThumbnail"
    >
      {{ t('photos.retry') }}
    </button>

    <button
      class="check"
      :class="{ checked: props.selected }"
      :aria-label="t('photos.selectAll')"
      @click.stop="$emit('toggle-select')"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round">
        <polyline points="20 6 9 17 4 12" />
      </svg>
    </button>

    <div v-if="props.photo.fileType === 'video'" class="badge video-badge">
      <svg viewBox="0 0 24 24" fill="currentColor">
        <polygon points="5 3 19 12 5 21 5 3" />
      </svg>
    </div>

    <div v-if="props.photo.downloaded" class="badge downloaded-badge">
      {{ t('photoCard.downloaded') }}
    </div>
  </div>
</template>

<style scoped>
.photo-card {
  position: relative;
  aspect-ratio: 1;
  border-radius: var(--radius-sm);
  overflow: hidden;
  cursor: pointer;
  transition: transform 0.15s;
  background: var(--color-overlay);
}

.photo-card:hover {
  transform: scale(1.02);
  z-index: 2;
}

.thumb {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

.skeleton {
  background: linear-gradient(100deg, var(--color-overlay) 25%, rgba(255, 255, 255, 0.72) 45%, var(--color-overlay) 65%);
  background-size: 220% 100%;
  animation: shimmer 1.4s ease-in-out infinite;
}

.thumbnail-retry {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  border: 0;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.58);
  color: #fff;
  padding: 6px 10px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

@keyframes shimmer {
  to { background-position: -220% 0; }
}

.check {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.7);
  background: rgba(0, 0, 0, 0.15);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity 0.15s, background 0.15s, border-color 0.15s;
  cursor: pointer;
  padding: 0;
}

.photo-card:hover .check {
  opacity: 1;
}

.photo-card.selected .check {
  opacity: 1;
  background: var(--color-blue);
  border-color: transparent;
}

.check svg {
  width: 13px;
  height: 13px;
  color: #fff;
  opacity: 0;
}

.photo-card.selected .check svg {
  opacity: 1;
}

.badge {
  position: absolute;
  font-size: 10px;
  font-weight: 600;
  color: #fff;
  background: rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  padding: 2px 6px;
  border-radius: 4px;
  display: flex;
  align-items: center;
  gap: 3px;
}

.video-badge {
  bottom: 6px;
  right: 6px;
}

.video-badge svg {
  width: 10px;
  height: 10px;
}

.downloaded-badge {
  bottom: 6px;
  left: 6px;
}
</style>
