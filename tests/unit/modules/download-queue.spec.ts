import { describe, test, expect } from 'vitest'
import { DownloadQueue } from '@electron/modules/download/download-queue'
import type { QueueItem } from '@electron/modules/download/download-types'
import {
  DEFAULT_CONCURRENCY,
  MIN_CONCURRENCY,
  MAX_CONCURRENCY,
} from '@shared/constants'

function makeItem(overrides: Partial<QueueItem> = {}): QueueItem {
  return {
    taskId: 'task-1',
    itemId: 'item-1',
    photoId: 'photo-1',
    filename: 'IMG_0001.jpg',
    fileSize: 1024,
    takenAt: '2024-01-15T10:00:00.000Z',
    retryCount: 0,
    ...overrides,
  }
}

describe('DownloadQueue', () => {
  test('returns items in FIFO order', () => {
    const queue = new DownloadQueue()
    queue.add(makeItem({ photoId: 'p1' }))
    queue.add(makeItem({ photoId: 'p2' }))
    queue.add(makeItem({ photoId: 'p3' }))

    expect(queue.take()?.photoId).toBe('p1')
    expect(queue.take()?.photoId).toBe('p2')
    expect(queue.take()?.photoId).toBe('p3')
    expect(queue.take()).toBeUndefined()
  })

  test('limits active items to maxConcurrency', () => {
    const queue = new DownloadQueue(2)
    queue.add(makeItem({ photoId: 'p1' }))
    queue.add(makeItem({ photoId: 'p2' }))
    queue.add(makeItem({ photoId: 'p3' }))

    expect(queue.take()?.photoId).toBe('p1')
    expect(queue.take()?.photoId).toBe('p2')
    // 已达并发上限，第三个取不出
    expect(queue.take()).toBeUndefined()
    expect(queue.activeCount).toBe(2)
    expect(queue.pendingCount).toBe(1)

    // 完成一个后，可以取出第三个
    queue.complete('p1')
    expect(queue.take()?.photoId).toBe('p3')
  })

  test('clamps concurrency to [1, 5]', () => {
    expect(new DownloadQueue(0).maxConcurrency).toBe(MIN_CONCURRENCY)
    expect(new DownloadQueue(-1).maxConcurrency).toBe(MIN_CONCURRENCY)
    expect(new DownloadQueue(6).maxConcurrency).toBe(MAX_CONCURRENCY)
    expect(new DownloadQueue(100).maxConcurrency).toBe(MAX_CONCURRENCY)
    expect(new DownloadQueue(3).maxConcurrency).toBe(DEFAULT_CONCURRENCY)
    expect(new DownloadQueue(1).maxConcurrency).toBe(1)
    expect(new DownloadQueue(5).maxConcurrency).toBe(5)
  })

  test('pause stops dispatching new work but keeps pending items', () => {
    const queue = new DownloadQueue(3)
    queue.add(makeItem({ photoId: 'p1' }))
    queue.add(makeItem({ photoId: 'p2' }))

    queue.pause('task-1')

    expect(queue.take()).toBeUndefined()
    expect(queue.pendingCount).toBe(2)
  })

  test('resume re-dispatches pending items for the resumed task', () => {
    const queue = new DownloadQueue(3)
    queue.add(makeItem({ taskId: 'task-1', photoId: 'p1' }))
    queue.add(makeItem({ taskId: 'task-2', photoId: 'p2' }))

    queue.pause('task-1')
    // task-2 的项仍可取出
    expect(queue.take()?.photoId).toBe('p2')
    // task-1 的项被跳过
    expect(queue.take()).toBeUndefined()

    queue.resume('task-1')
    expect(queue.take()?.photoId).toBe('p1')
  })

  test('pause only affects the specified task', () => {
    const queue = new DownloadQueue(3)
    queue.add(makeItem({ taskId: 'task-a', photoId: 'pa' }))
    queue.add(makeItem({ taskId: 'task-b', photoId: 'pb' }))

    queue.pause('task-a')
    // task-b 仍可取出
    expect(queue.take()?.photoId).toBe('pb')
    // task-a 被跳过
    expect(queue.take()).toBeUndefined()

    queue.resume('task-a')
    expect(queue.take()?.photoId).toBe('pa')
  })

  test('cancel without taskId clears all pending items', () => {
    const queue = new DownloadQueue(3)
    queue.add(makeItem({ taskId: 'task-1', photoId: 'p1' }))
    queue.add(makeItem({ taskId: 'task-2', photoId: 'p2' }))

    queue.cancel()

    expect(queue.pendingCount).toBe(0)
    expect(queue.take()).toBeUndefined()
  })

  test('cancel with taskId removes only that task items', () => {
    const queue = new DownloadQueue(3)
    queue.add(makeItem({ taskId: 'task-1', photoId: 'p1' }))
    queue.add(makeItem({ taskId: 'task-1', photoId: 'p1b' }))
    queue.add(makeItem({ taskId: 'task-2', photoId: 'p2' }))

    queue.cancel('task-1')

    expect(queue.pendingCount).toBe(1)
    expect(queue.take()?.photoId).toBe('p2')
  })

  test('complete releases the active slot', () => {
    const queue = new DownloadQueue(1)
    queue.add(makeItem({ photoId: 'p1' }))
    queue.add(makeItem({ photoId: 'p2' }))

    expect(queue.take()?.photoId).toBe('p1')
    expect(queue.take()).toBeUndefined() // at capacity
    expect(queue.activeCount).toBe(1)

    queue.complete('p1')
    expect(queue.activeCount).toBe(0)
    expect(queue.take()?.photoId).toBe('p2')
  })

  test('complete is idempotent for unknown photoId', () => {
    const queue = new DownloadQueue(1)
    queue.complete('nonexistent')
    expect(queue.activeCount).toBe(0)
  })
})
