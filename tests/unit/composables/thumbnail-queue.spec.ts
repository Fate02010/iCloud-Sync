import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { useThumbnailQueue } from '@/composables/use-thumbnail-queue'

const thumbnail = vi.fn<(photoId: string) => Promise<string>>()

beforeEach(() => {
  thumbnail.mockReset()
  Object.assign(window, { electronAPI: { photo: { thumbnail } } })
})

afterEach(() => {
  vi.useRealTimers()
})

async function flushQueue(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('useThumbnailQueue', () => {
  test('does not serialize the entire account when the first thumbnail fails', async () => {
    const queue = useThumbnailQueue()
    thumbnail.mockImplementation(async (mediaId) => {
      if (mediaId === 'first-failure') throw new Error('network unavailable')
      return 'data:image/jpeg;base64,QQ=='
    })

    queue.enqueue('account-independent', 'first-failure', 0)
    queue.enqueue('account-independent', 'second-photo', 1)
    await flushQueue()

    expect(thumbnail).toHaveBeenCalledWith('first-failure')
    expect(thumbnail).toHaveBeenCalledWith('second-photo')
    expect(queue.stateFor('account-independent', 'second-photo').value).toBe('ready')
    queue.invalidateAccount('account-independent')
  })

  test('starts at most two thumbnail requests at a time', async () => {
    const queue = useThumbnailQueue()
    const resolveRequests: Array<(value: string) => void> = []
    thumbnail.mockImplementation(async () => await new Promise<string>((resolve) => {
      resolveRequests.push(resolve)
    }))

    for (const id of ['1', '2', '3']) queue.enqueue('account-capacity', id, 0)
    await flushQueue()
    expect(thumbnail).toHaveBeenCalledTimes(2)

    resolveRequests[0]?.('data:image/jpeg;base64,QQ==')
    resolveRequests[1]?.('data:image/jpeg;base64,QQ==')
    await flushQueue()
    expect(thumbnail).toHaveBeenCalledTimes(3)
    resolveRequests[2]?.('data:image/jpeg;base64,QQ==')
    await flushQueue()
    queue.invalidateAccount('account-capacity')
  })

  test('ignores a stale completion after account work is invalidated', async () => {
    const queue = useThumbnailQueue()
    let resolveRequest: ((value: string) => void) | undefined
    thumbnail.mockImplementation(async () => await new Promise<string>((resolve) => {
      resolveRequest = resolve
    }))

    queue.enqueue('account-invalidated', 'media-a', 0)
    await flushQueue()
    queue.invalidateAccount('account-invalidated')
    resolveRequest?.('data:image/jpeg;base64,QQ==')
    await flushQueue()

    expect(queue.stateFor('account-invalidated', 'media-a').value).toBe('placeholder')
  })

  test('automatically retries a failed thumbnail three times before marking it failed', async () => {
    vi.useFakeTimers()
    const queue = useThumbnailQueue()
    thumbnail.mockRejectedValue(new Error('network unavailable'))

    queue.enqueue('account-retry', 'media-a', 0)
    await flushQueue()
    expect(thumbnail).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1_000)
    await vi.advanceTimersByTimeAsync(2_000)
    await vi.advanceTimersByTimeAsync(4_000)
    await flushQueue()

    expect(thumbnail).toHaveBeenCalledTimes(4)
    expect(queue.stateFor('account-retry', 'media-a').value).toBe('failed')
    queue.invalidateAccount('account-retry')
  })

  test('restores a failed preview when its recovery probe succeeds', async () => {
    vi.useFakeTimers()
    const queue = useThumbnailQueue()
    let attempts = 0
    thumbnail.mockImplementation(async () => {
      attempts++
      if (attempts <= 4) throw new Error('network unavailable')
      return 'data:image/jpeg;base64,QQ=='
    })

    queue.enqueue('account-recovery', 'media-a', 0)
    await flushQueue()
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.advanceTimersByTimeAsync(2_000)
    await vi.advanceTimersByTimeAsync(4_000)
    await flushQueue()
    expect(queue.stateFor('account-recovery', 'media-a').value).toBe('failed')

    await vi.advanceTimersByTimeAsync(30_000)
    await flushQueue()
    expect(queue.stateFor('account-recovery', 'media-a').value).toBe('ready')
    queue.invalidateAccount('account-recovery')
  })
})
