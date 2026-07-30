/**
 * ProgressTracker：按 taskId 节流进度回调，最多每 PROGRESS_THROTTLE_MS 发送一次。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §5.2）：
 * - emit() 检查距上次发送是否已过 throttleMs；未过则丢弃（不缓存最新值）。
 * - flush() 绕过节流强制发送，用于任务完成时的最终进度。
 * - now() 可注入，测试用于精确控制时间窗口。
 * - 不缓存被丢弃的进度值：进度由调用方在每次文件完成后重新构造。
 */

import { PROGRESS_THROTTLE_MS } from '@shared/constants'
import type { DownloadProgress } from '@shared/ipc-types'
import type { ProgressCallback } from './download-types'

export class ProgressTracker {
  private readonly callback: ProgressCallback
  private readonly throttleMs: number
  private readonly now: () => number
  private lastEmit = new Map<string, number>()

  constructor(
    callback: ProgressCallback,
    throttleMs: number = PROGRESS_THROTTLE_MS,
    now: () => number = Date.now,
  ) {
    this.callback = callback
    this.throttleMs = throttleMs
    this.now = now
  }

  /** 距上次发送已过 throttleMs（或首次发送）时调用回调；否则丢弃。 */
  emit(progress: DownloadProgress): void {
    const now = this.now()
    const last = this.lastEmit.get(progress.taskId)
    if (last === undefined || now - last >= this.throttleMs) {
      this.lastEmit.set(progress.taskId, now)
      this.callback(progress)
    }
  }

  /** 绕过节流强制发送，并更新 lastEmit。 */
  flush(progress: DownloadProgress): void {
    this.lastEmit.set(progress.taskId, this.now())
    this.callback(progress)
  }

  /** 重置某任务的 lastEmit，用于任务结束后清理。 */
  reset(taskId: string): void {
    this.lastEmit.delete(taskId)
  }
}
