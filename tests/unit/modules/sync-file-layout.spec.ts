import { describe, expect, test } from 'vitest'
import { resolveSyncRelativePath, stagingDirectoryFor } from '@electron/modules/sync/sync-file-layout'

describe('sync file layout', () => {
  test('uses the account-relative year/month path and a stable suffix only after a conflict', () => {
    expect(resolveSyncRelativePath({
      appleId: 'a@icloud.com',
      filename: 'IMG_1.JPG',
      takenAt: '2026-08-01T00:00:00Z',
      remoteId: 'remote-a',
      directoryStructure: 'year-month',
      occupied: new Set(),
    })).toBe('a@icloud.com/2026/08/IMG_1.JPG')

    expect(resolveSyncRelativePath({
      appleId: 'a@icloud.com',
      filename: 'IMG_1.JPG',
      takenAt: '2026-08-01T00:00:00Z',
      remoteId: 'remote-b',
      directoryStructure: 'year-month',
      occupied: new Set(['a@icloud.com/2026/08/IMG_1.JPG']),
    })).toMatch(/^a@icloud\.com\/2026\/08\/IMG_1--[a-f0-9]{12}\.JPG$/)
  })

  test('supports all configured directory structures and keeps staging on the target volume', () => {
    const input = {
      appleId: 'a@icloud.com',
      filename: 'IMG_1.JPG',
      takenAt: '2026-08-01T12:34:56Z',
      remoteId: 'remote-a',
      occupied: new Set<string>(),
    }
    expect(resolveSyncRelativePath({ ...input, directoryStructure: 'year' })).toBe('a@icloud.com/2026/IMG_1.JPG')
    expect(resolveSyncRelativePath({ ...input, directoryStructure: 'year-month-day' })).toBe('a@icloud.com/2026/08/01/IMG_1.JPG')
    expect(resolveSyncRelativePath({ ...input, directoryStructure: 'flat' })).toBe('a@icloud.com/IMG_1.JPG')
    expect(stagingDirectoryFor('/Volumes/backup', 'run-1')).toBe('/Volumes/backup/.icloud-sync-staging/run-1')
  })
})
