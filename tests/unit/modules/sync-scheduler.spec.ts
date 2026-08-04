import { describe, expect, test, vi } from 'vitest'
import { SyncScheduler } from '@electron/modules/sync/sync-scheduler'

const ACCOUNT_ID = 'account-a'

describe('SyncScheduler', () => {
  test('queues one incremental trigger while a selected download is active', async () => {
    vi.useFakeTimers()
    try {
      const hasActiveTask = vi.fn(() => true)
      const prepare = vi.fn(async () => ({ runId: 'run-1', candidateFiles: 1 }))
      const scheduler = new SyncScheduler({
        downloads: { hasActiveTask },
        syncManager: { prepare },
      })
      scheduler.start({ accountId: ACCOUNT_ID, syncFrequency: 'daily' })

      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
      expect(prepare).not.toHaveBeenCalled()
      expect(scheduler.isPending(ACCOUNT_ID)).toBe(true)

      hasActiveTask.mockReturnValue(false)
      await scheduler.onWorkSettled(ACCOUNT_ID)
      expect(prepare).toHaveBeenCalledWith(ACCOUNT_ID, 'incremental')
    } finally {
      vi.useRealTimers()
    }
  })

  test('does not create timers for manual frequency and can stop all timers', async () => {
    vi.useFakeTimers()
    try {
      const prepare = vi.fn(async () => ({ runId: 'run-1', candidateFiles: 0 }))
      const scheduler = new SyncScheduler({ syncManager: { prepare } })
      scheduler.start({ accountId: ACCOUNT_ID, syncFrequency: 'manual' })
      await vi.advanceTimersByTimeAsync(7 * 24 * 60 * 60 * 1000)
      expect(prepare).not.toHaveBeenCalled()
      scheduler.start({ accountId: ACCOUNT_ID, syncFrequency: 'daily' })
      scheduler.stop()
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
      expect(prepare).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
