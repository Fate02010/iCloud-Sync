import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { useThumbnailQueue } from '@/composables/use-thumbnail-queue'

const thumbnail = vi.fn<(photoId: string) => Promise<string>>()

beforeEach(() => {
  thumbnail.mockReset()
  Object.assign(window, {
    electronAPI: {
      photo: { thumbnail },
    },
  })
})

afterEach(() => {
  vi.useRealTimers()
})

async function flushQueue(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('useThumbnailQueue', () => {
  test('never starts more than four thumbnail IPC requests', async () => {
    const queue = useThumbnailQueue()
    const resolveRequests: Array<(value: string) => void> = []
    thumbnail.mockImplementation(async () => await new Promise<string>((resolve) => {
      resolveRequests.push(resolve)
    }))

    for (const id of ['1', '2', '3', '4', '5']) queue.enqueue('account-a', id, 0)
    await flushQueue()

    expect(thumbnail).toHaveBeenCalledTimes(4)
    for (const resolve of resolveRequests) resolve('data:image/jpeg;base64,QQ==')
    await flushQueue()
    resolveRequests[4]?.('data:image/jpeg;base64,QQ==')
    await flushQueue()
  })

  test('ignores a stale completion after account work is invalidated', async () => {
    const queue = useThumbnailQueue()
    let resolveRequest: ((value: string) => void) | undefined
    thumbnail.mockImplementation(async () => await new Promise<string>((resolve) => {
      resolveRequest = resolve
    }))

    queue.enqueue('account-a', 'media-a', 0)
    await flushQueue()
    queue.invalidateAccount('account-a')
    resolveRequest?.('data:image/jpeg;base64,QQ==')
    await flushQueue()

    expect(queue.stateFor('account-a', 'media-a').value).toBe('placeholder')
  })

  test('releases the queue after an invalid thumbnail response', async () => {
    vi.useFakeTimers()
    const queue = useThumbnailQueue()
    thumbnail.mockResolvedValueOnce('not-an-image').mockResolvedValueOnce('data:image/jpeg;base64,QQ==')

    queue.enqueue('account-a', 'invalid-media', 0)
    queue.enqueue('account-a', 'next-media', 0)
    await flushQueue()

    expect(queue.stateFor('account-a', 'invalid-media').value).toBe('queued')
    expect(queue.stateFor('account-a', 'next-media').value).toBe('ready')
  })

  test('automatically retries a failed thumbnail three times before marking it failed', async () => {
    vi.useFakeTimers()
    const queue = useThumbnailQueue()
    thumbnail.mockRejectedValue(new Error('network unavailable'))

    queue.enqueue('account-a', 'media-a', 0)
    await flushQueue()
    expect(thumbnail).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1_000)
    await flushQueue()
    expect(thumbnail).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(2_000)
    await flushQueue()
    expect(thumbnail).toHaveBeenCalledTimes(3)

    await vi.advanceTimersByTimeAsync(4_000)
    await flushQueue()
    expect(thumbnail).toHaveBeenCalledTimes(4)
    expect(queue.stateFor('account-a', 'media-a').value).toBe('failed')

    queue.cancel('account-a', 'media-a')
    queue.enqueue('account-a', 'media-a', 0)
    await flushQueue()
    expect(thumbnail).toHaveBeenCalledTimes(4)
  })
})
