import { defineStore } from 'pinia'
import { ref } from 'vue'
import type {
  DownloadError,
  DownloadProgress,
  DownloadResult,
} from '@shared/ipc-types'

/**
 * downloadStore：渲染进程侧下载任务状态镜像。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §5.2 / §5.3 / §5.4）：
 * - 确认门控：prepareDownload 仅暂存 selection，confirmStart 才发起 IPC start；cancelConfirm 丢弃。
 * - 事件分流：onProgress/onComplete/onError 均以 taskId 为边界，互不污染。
 * - 恢复任务：onProgress 收到未知 taskId 时自动以 'paused' 状态登记并加入 recoveredTaskIds，
 *   由 UI 提示用户选择继续；resume 后从 recoveredTaskIds 移除。
 * - failedFiles 与 tasks 分离：retryFailed 只清空失败列表，不影响 task。
 * - 不持有任何凭证或 token；所有持久化由主进程负责。
 */

export type DownloadTaskStatus = 'pending' | 'running' | 'paused' | 'completed' | 'cancelled'

export interface DownloadTask {
  taskId: string
  status: DownloadTaskStatus
  totalFiles: number
  completedFiles: number
  failedFiles: number
  totalBytes: number
  downloadedBytes: number
  speed: number
  eta: number
  currentFile: string
  targetDir: string
}

export interface PendingSelection {
  fileIds: string[]
  estimatedSize: number
  targetDir: string
}

function buildTaskFromProgress(
  progress: DownloadProgress,
  status: DownloadTaskStatus,
  targetDir: string,
): DownloadTask {
  return {
    taskId: progress.taskId,
    status,
    totalFiles: progress.totalFiles,
    completedFiles: progress.completedFiles,
    failedFiles: progress.failedFiles,
    totalBytes: progress.totalBytes,
    downloadedBytes: progress.downloadedBytes,
    speed: progress.speed,
    eta: progress.eta,
    currentFile: progress.currentFile,
    targetDir,
  }
}

export const useDownloadStore = defineStore('download', () => {
  const tasks = ref<Record<string, DownloadTask>>({})
  const failedFiles = ref<Record<string, DownloadError[]>>({})
  const pendingSelection = ref<PendingSelection | null>(null)
  const recoveredTaskIds = ref<Set<string>>(new Set())

  function prepareDownload(fileIds: string[], estimatedSize: number, targetDir: string): void {
    pendingSelection.value = { fileIds, estimatedSize, targetDir }
  }

  function cancelConfirm(): void {
    pendingSelection.value = null
  }

  async function confirmStart(): Promise<void> {
    const sel = pendingSelection.value
    if (!sel) return
    // 展开为普通数组，避免 Vue 响应式 Proxy 无法被 Electron IPC 结构化克隆
    const taskId = await window.electronAPI.download.start([...sel.fileIds], sel.targetDir)
    tasks.value = {
      ...tasks.value,
      [taskId]: {
        taskId,
        status: 'running',
        totalFiles: 0,
        completedFiles: 0,
        failedFiles: 0,
        totalBytes: 0,
        downloadedBytes: 0,
        speed: 0,
        eta: 0,
        currentFile: '',
        targetDir: sel.targetDir,
      },
    }
    pendingSelection.value = null
  }

  function onProgress(progress: DownloadProgress): void {
    const existing = tasks.value[progress.taskId]
    if (existing) {
      tasks.value = {
        ...tasks.value,
        [progress.taskId]: {
          ...existing,
          totalFiles: progress.totalFiles,
          completedFiles: progress.completedFiles,
          failedFiles: progress.failedFiles,
          totalBytes: progress.totalBytes,
          downloadedBytes: progress.downloadedBytes,
          speed: progress.speed,
          eta: progress.eta,
          currentFile: progress.currentFile,
        },
      }
      return
    }
    // 未知任务：视为崩溃恢复，登记为 paused 等待用户选择继续。
    tasks.value = {
      ...tasks.value,
      [progress.taskId]: buildTaskFromProgress(progress, 'paused', ''),
    }
    const next = new Set(recoveredTaskIds.value)
    next.add(progress.taskId)
    recoveredTaskIds.value = next
  }

  function onComplete(result: DownloadResult): void {
    const existing = tasks.value[result.taskId]
    if (!existing) return
    tasks.value = {
      ...tasks.value,
      [result.taskId]: {
        ...existing,
        status: 'completed',
        totalFiles: result.totalFiles,
        completedFiles: result.completedFiles,
        failedFiles: result.failedFiles,
        totalBytes: result.totalBytes,
      },
    }
  }

  function onError(error: DownloadError): void {
    const list = failedFiles.value[error.taskId] ?? []
    failedFiles.value = {
      ...failedFiles.value,
      [error.taskId]: [...list, error],
    }
  }

  function markRecovered(taskId: string): void {
    const next = new Set(recoveredTaskIds.value)
    next.add(taskId)
    recoveredTaskIds.value = next
  }

  async function pause(taskId: string): Promise<void> {
    await window.electronAPI.download.pause(taskId)
    const existing = tasks.value[taskId]
    if (!existing) return
    tasks.value = { ...tasks.value, [taskId]: { ...existing, status: 'paused' } }
  }

  async function resume(taskId: string): Promise<void> {
    await window.electronAPI.download.resume(taskId)
    const existing = tasks.value[taskId]
    if (existing) {
      tasks.value = { ...tasks.value, [taskId]: { ...existing, status: 'running' } }
    }
    if (recoveredTaskIds.value.has(taskId)) {
      const next = new Set(recoveredTaskIds.value)
      next.delete(taskId)
      recoveredTaskIds.value = next
    }
  }

  async function cancel(taskId: string): Promise<void> {
    await window.electronAPI.download.cancel(taskId)
    const nextTasks = { ...tasks.value }
    delete nextTasks[taskId]
    tasks.value = nextTasks
    const nextFailed = { ...failedFiles.value }
    delete nextFailed[taskId]
    failedFiles.value = nextFailed
    if (recoveredTaskIds.value.has(taskId)) {
      const next = new Set(recoveredTaskIds.value)
      next.delete(taskId)
      recoveredTaskIds.value = next
    }
  }

  async function retryFailed(taskId: string): Promise<void> {
    await window.electronAPI.download.retryFailed(taskId)
    failedFiles.value = { ...failedFiles.value, [taskId]: [] }
  }

  return {
    tasks,
    failedFiles,
    pendingSelection,
    recoveredTaskIds,
    prepareDownload,
    cancelConfirm,
    confirmStart,
    onProgress,
    onComplete,
    onError,
    markRecovered,
    pause,
    resume,
    cancel,
    retryFailed,
  }
})
