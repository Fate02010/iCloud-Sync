<script setup lang="ts">
/**
 * PhotoDetail：照片详情弹窗。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §3.4）：
 * - 展示文件名、拍摄时间、文件大小、分辨率、文件类型、所属相册、本地路径。
 * - 复用 AppModal 容器，仅承担信息展示与下载/关闭动作。
 * - localPath 仅在已下载时显示；未下载时显示「未下载」状态。
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PhotoMetadata } from '@shared/ipc-types'
import AppModal from '@/components/ui/app-modal.vue'

const props = defineProps<{
  open: boolean
  photo: PhotoMetadata | null
  albumName?: string
}>()

const emit = defineEmits<{
  close: []
  download: [photoId: string]
}>()

const { t } = useI18n()

const formattedSize = computed(() => {
  const size = props.photo?.fileSize ?? 0
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`
})

const formattedDate = computed(() => {
  if (!props.photo) return ''
  const d = new Date(props.photo.takenAt)
  return d.toLocaleString()
})

const resolution = computed(() => {
  if (!props.photo) return ''
  return `${props.photo.width} × ${props.photo.height}`
})

function onDownload(): void {
  if (props.photo) emit('download', props.photo.id)
}
</script>

<template>
  <AppModal :open="props.open" :title="t('photoDetail.title')" @close="$emit('close')">
    <div v-if="props.photo" class="photo-detail">
      <dl class="detail-list">
        <div class="detail-row">
          <dt>{{ t('photoDetail.filename') }}</dt>
          <dd>{{ props.photo.filename }}</dd>
        </div>
        <div class="detail-row">
          <dt>{{ t('photoDetail.takenAt') }}</dt>
          <dd>{{ formattedDate }}</dd>
        </div>
        <div class="detail-row">
          <dt>{{ t('photoDetail.fileSize') }}</dt>
          <dd>{{ formattedSize }}</dd>
        </div>
        <div class="detail-row">
          <dt>{{ t('photoDetail.resolution') }}</dt>
          <dd>{{ resolution }}</dd>
        </div>
        <div class="detail-row">
          <dt>{{ t('photoDetail.fileType') }}</dt>
          <dd>{{ props.photo.fileType }}</dd>
        </div>
        <div class="detail-row">
          <dt>{{ t('photoDetail.album') }}</dt>
          <dd>{{ props.albumName ?? t('photoDetail.noAlbum') }}</dd>
        </div>
        <div class="detail-row">
          <dt>{{ t('photoDetail.downloaded') }}</dt>
          <dd>
            <span v-if="props.photo.downloaded">{{ t('photoDetail.downloaded') }}</span>
            <span v-else class="not-downloaded">{{ t('photoDetail.notDownloaded') }}</span>
          </dd>
        </div>
        <div v-if="props.photo.downloaded && props.photo.localPath" class="detail-row">
          <dt>{{ t('photoDetail.localPath') }}</dt>
          <dd class="local-path">{{ props.photo.localPath }}</dd>
        </div>
      </dl>

      <div class="detail-actions">
        <button class="detail-btn primary" @click="onDownload">
          {{ t('photoDetail.download') }}
        </button>
      </div>
    </div>
  </AppModal>
</template>

<style scoped>
.photo-detail {
  min-width: 360px;
}

.detail-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
}

.detail-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  font-size: 13px;
}

.detail-row dt {
  flex: 0 0 96px;
  color: var(--color-text-secondary);
  font-weight: 500;
}

.detail-row dd {
  flex: 1;
  margin: 0;
  color: var(--color-text-primary);
  word-break: break-all;
}

.local-path {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 12px;
}

.not-downloaded {
  color: var(--color-text-tertiary);
}

.detail-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--color-divider);
}

.detail-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 500;
  border: none;
  cursor: pointer;
  font-family: inherit;
}

.detail-btn.primary {
  background: var(--color-blue);
  color: #fff;
}

.detail-btn.primary:hover {
  filter: brightness(1.1);
}
</style>
