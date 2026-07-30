import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { SyncPreview, SyncProgress, SyncResult } from '@shared/ipc-types'

/**
 * syncStore：渲染进程侧的增量同步状态机镜像。
 *
 * - startSync 调用 IPC sync.start，并订阅 sync:preview / sync:progress / sync:complete 事件。
 * - confirmSync 在用户确认预览后调用 IPC sync.confirm，返回 taskId 供下载视图跟踪。
 * - 状态字段：status 标识当前阶段；preview/progress/result 分别对应三阶段事件 payload。
 * - 不持有任何凭证或 token；所有持久化由主进程负责。
 */
export const useSyncStore = defineStore('sync', () => {
  type SyncStatus = 'idle' | 'scanning' | 'previewing' | 'syncing' | 'completed'

  const status = ref<SyncStatus>('idle')
  const preview = ref<SyncPreview | null>(null)
  const progress = ref<SyncProgress | null>(null)
  const result = ref<SyncResult | null>(null)
  const error = ref<string | undefined>(undefined)

  let unsubscribe: (() => void) | null = null

  /** 订阅主进程推送的 sync 事件；重复调用安全（仅首次注册）。 */
  function subscribe(): void {
    if (unsubscribe) return
    const offPreview = window.electronEvents.on('sync:preview', (p: SyncPreview) => {
      preview.value = p
      status.value = 'previewing'
    })
    const offProgress = window.electronEvents.on(
      'sync:progress',
      (p: SyncProgress) => {
        progress.value = p
        status.value = 'syncing'
      },
    )
    const offComplete = window.electronEvents.on('sync:complete', (r: SyncResult) => {
      result.value = r
      status.value = 'completed'
    })
    unsubscribe = () => {
      offPreview()
      offProgress()
      offComplete()
      unsubscribe = null
    }
  }

  /** 触发扫描阶段；重置状态并订阅事件。 */
  async function startSync(): Promise<void> {
    status.value = 'scanning'
    preview.value = null
    progress.value = null
    result.value = null
    error.value = undefined
    subscribe()
    await window.electronAPI.sync.start()
  }

  /** 用户确认预览后触发下载阶段；返回 taskId。 */
  async function confirmSync(): Promise<string> {
    status.value = 'syncing'
    return await window.electronAPI.sync.confirm()
  }

  /** 重置到 idle 状态；保留事件订阅以便下次同步。 */
  function reset(): void {
    status.value = 'idle'
    preview.value = null
    progress.value = null
    result.value = null
    error.value = undefined
  }

  return { status, preview, progress, result, error, startSync, confirmSync, reset }
})
