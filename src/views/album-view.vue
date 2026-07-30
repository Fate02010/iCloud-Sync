<script setup lang="ts">
/**
 * AlbumView：相册列表视图。
 *
 * 设计要点（对齐 docs/ui-prototype/albums.html）：
 * - 进入时通过 IPC 拉取相册列表，按 source 分组为「我的相册」与「媒体类型」。
 * - 卡片点击 emit open，由路由层决定后续导航。
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Album } from '@shared/ipc-types'

const emit = defineEmits<{
  open: [album: Album]
}>()

const { t } = useI18n()

const albums = ref<Album[]>([])
const loading = ref(false)

const myAlbums = computed(() => albums.value.filter((a) => a.source === 'user'))
const smartAlbums = computed(() => albums.value.filter((a) => a.source === 'smart'))

async function loadAlbums(): Promise<void> {
  loading.value = true
  try {
    albums.value = await window.electronAPI.photo.albums()
  } catch {
    albums.value = []
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void loadAlbums()
})

function onOpen(album: Album): void {
  emit('open', album)
}

function albumGradient(id: string): string {
  const hue = id.split('').reduce((s, c) => s + c.charCodeAt(0), 0) % 360
  return `linear-gradient(135deg, hsl(${hue}, 70%, 65%), hsl(${(hue + 60) % 360}, 70%, 55%))`
}
</script>

<template>
  <div class="album-view">
    <div class="album-toolbar">
      <span class="toolbar-title">{{ t('albums.title') }}</span>
    </div>

    <div class="album-content">
      <div v-if="loading && albums.length === 0" class="empty-state">
        {{ t('photos.loading') }}
      </div>

      <div v-else-if="albums.length === 0" class="empty-state">
        {{ t('albums.empty') }}
      </div>

      <template v-else>
        <section v-if="myAlbums.length > 0" class="album-section">
          <header class="section-header">
            <span class="section-title">{{ t('albums.myAlbums') }}</span>
            <span class="section-source">{{ t('albums.source') }}</span>
            <span class="section-count">{{ myAlbums.length }}</span>
          </header>
          <div class="album-grid">
            <button
              v-for="album in myAlbums"
              :key="album.id"
              class="album-card"
              @click="onOpen(album)"
            >
              <div class="album-cover" :style="{ background: albumGradient(album.id) }"></div>
              <div class="album-info">
                <div class="album-name">{{ album.name }}</div>
                <div class="album-meta">{{ t('albums.count', { count: album.photoCount }) }}</div>
              </div>
            </button>
          </div>
        </section>

        <section v-if="smartAlbums.length > 0" class="album-section">
          <header class="section-header">
            <span class="section-title">{{ t('albums.mediaTypes') }}</span>
            <span class="section-source">{{ t('albums.source') }}</span>
            <span class="section-count">{{ smartAlbums.length }}</span>
          </header>
          <div class="album-grid">
            <button
              v-for="album in smartAlbums"
              :key="album.id"
              class="album-card"
              @click="onOpen(album)"
            >
              <div class="album-cover" :style="{ background: albumGradient(album.id) }"></div>
              <div class="album-info">
                <div class="album-name">{{ album.name }}</div>
                <div class="album-meta">{{ t('albums.count', { count: album.photoCount }) }}</div>
              </div>
            </button>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>

<style scoped>
.album-view {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.album-toolbar {
  height: var(--toolbar-height);
  display: flex;
  align-items: center;
  padding: 0 24px;
  border-bottom: 1px solid var(--color-card-border);
  background: var(--color-toolbar-bg);
  backdrop-filter: var(--backdrop-filter);
  -webkit-backdrop-filter: var(--backdrop-filter);
  flex-shrink: 0;
}

.toolbar-title {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.album-content {
  flex: 1;
  overflow-y: auto;
  padding: 24px;
}

.album-section {
  margin-bottom: 32px;
}

.section-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

.section-title {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.section-source {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  border-radius: var(--radius-sm);
  font-size: 11px;
  font-weight: 600;
  background: var(--color-blue-soft);
  color: var(--color-blue);
}

.section-count {
  font-size: 13px;
  color: var(--color-text-tertiary);
  margin-left: auto;
}

.album-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 16px;
}

.album-card {
  cursor: pointer;
  transition: transform 0.15s;
  background: none;
  border: none;
  padding: 0;
  text-align: left;
  font-family: inherit;
}

.album-card:hover {
  transform: translateY(-2px);
}

.album-cover {
  position: relative;
  aspect-ratio: 1;
  border-radius: var(--radius-md);
  overflow: hidden;
  box-shadow: var(--shadow-sm);
}

.album-info {
  padding: 8px 2px 0;
}

.album-name {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--color-text-primary);
}

.album-meta {
  font-size: 11px;
  color: var(--color-text-tertiary);
  margin-top: 1px;
}

.empty-state {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-tertiary);
  font-size: 14px;
  min-height: 200px;
}
</style>
