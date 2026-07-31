import { describe, expect, test } from 'vitest'
import { SystemService } from '@electron/modules/system/system-service'

describe('SystemService.getVolumeIdentity', () => {
  test('returns the filesystem device identifier for the target directory', async () => {
    const service = new SystemService({
      stat: async () => ({ dev: 16777232 }),
    })

    await expect(service.getVolumeIdentity('/Volumes/Photo Backup')).resolves.toBe('16777232')
  })
})
