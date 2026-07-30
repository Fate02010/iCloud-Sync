/**
 * DownloadQueue：FIFO 下载队列，支持并发限制与按任务暂停/恢复/取消。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §5.4）：
 * - 并发控制通过 active Set 跟踪在途 photoId，take() 在 active.size >= maxConcurrency 时返回 undefined。
 * - 暂停按 taskId 粒度：take() 跳过属于已暂停任务的待处理项；running stream 不受影响。
 * - cancel(taskId?) 清理 pending；不影响 active（由 engine 决定是否销毁流）。
 * - complete(photoId) 释放并发槽位；对未知 photoId 幂等。
 */

import {
  DEFAULT_CONCURRENCY,
  MIN_CONCURRENCY,
  MAX_CONCURRENCY,
} from '@shared/constants'
import type { QueueItem } from './download-types'

/** 将并发数裁剪到 [MIN, MAX] 区间。 */
export function clampConcurrency(n: number): number {
  if (!Number.isFinite(n) || n < MIN_CONCURRENCY) return MIN_CONCURRENCY
  if (n > MAX_CONCURRENCY) return MAX_CONCURRENCY
  return Math.floor(n)
}

export class DownloadQueue {
  private readonly _maxConcurrency: number
  private pending: QueueItem[] = []
  private active = new Set<string>()
  private pausedTasks = new Set<string>()

  constructor(maxConcurrency: number = DEFAULT_CONCURRENCY) {
    this._maxConcurrency = clampConcurrency(maxConcurrency)
  }

  get maxConcurrency(): number {
    return this._maxConcurrency
  }

  /** 入队一个待处理项。 */
  add(item: QueueItem): void {
    this.pending.push(item)
  }

  /**
   * 取出下一个可处理项。
   * 返回 undefined 的条件：已达并发上限、队列为空、或所有剩余项均属于已暂停任务。
   */
  take(): QueueItem | undefined {
    if (this.active.size >= this._maxConcurrency) return undefined
    const idx = this.pending.findIndex((i) => !this.pausedTasks.has(i.taskId))
    if (idx === -1) return undefined
    const [item] = this.pending.splice(idx, 1)
    this.active.add(item.photoId)
    return item
  }

  /** 标记某 photoId 的处理已完成，释放并发槽位。 */
  complete(photoId: string): void {
    this.active.delete(photoId)
  }

  /** 暂停指定任务：take() 将跳过该任务的待处理项。 */
  pause(taskId: string): void {
    this.pausedTasks.add(taskId)
  }

  /** 恢复指定任务：take() 重新返回该任务的待处理项。 */
  resume(taskId: string): void {
    this.pausedTasks.delete(taskId)
  }

  /**
   * 取消待处理项。
   * 不传 taskId → 清空全部 pending；传 taskId → 仅清空该任务的 pending。
   * 不影响 active（运行中的流由 engine 管理）。
   */
  cancel(taskId?: string): void {
    if (taskId === undefined) {
      this.pending = []
      return
    }
    this.pending = this.pending.filter((i) => i.taskId !== taskId)
  }

  get pendingCount(): number {
    return this.pending.length
  }

  get activeCount(): number {
    return this.active.size
  }

  get isPaused(): boolean {
    return this.pausedTasks.size > 0
  }

  /** 判断指定任务是否被暂停。 */
  isTaskPaused(taskId: string): boolean {
    return this.pausedTasks.has(taskId)
  }
}
