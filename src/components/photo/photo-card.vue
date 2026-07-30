<script setup lang="ts">
/**
 * PhotoCard：照片网格中的单个卡片。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §3.2）：
 * - 点击卡片主体打开详情；点击勾选按钮切换选择。
 * - 缩略图占位用基于 id 的稳定渐变色，待 thumbnailUrl 注入后切换。
 * - 视频卡片右下角显示播放图标徽章；已下载显示已下载徽章。
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PhotoMetadata } from '@shared/ipc-types'

const props = defineProps<{
  photo: PhotoMetadata
  selected: boolean
}>()

defineEmits<{
  'toggle-select': []
  open: []
}>()

const { t } = useI18n()

const placeholderGradient = computed(() => {
  const hue = props.photo.id.split('').reduce((s, c) => s + c.charCodeAt(0), 0) % 360
  return `linear-gradient(135deg, hsl(${hue}, 70%, 65%), hsl(${(hue + 60) % 360}, 70%, 55%))`
})
</script>

<template>
  <div
    class="photo-card"
    :class="{ selected: props.selected }"
    @click="$emit('open')"
  >
    <div class="thumb" :style="{ background: placeholderGradient }"></div>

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
