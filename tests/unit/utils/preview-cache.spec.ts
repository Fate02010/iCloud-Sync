import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { DiskPreviewCache } from '@electron/utils/preview-cache'

const JPEG_DATA_URL = 'data:image/jpeg;base64,MTIzNDU2Nzg5MA=='
const LARGE_JPEG_DATA_URL = `data:image/jpeg;base64,${'a'.repeat(100)}`
const temporaryDirectories: string[] = []

async function createCache(maxBytes = 1024): Promise<DiskPreviewCache> {
  const directory = await mkdtemp(join(tmpdir(), 'icloud-sync-preview-cache-'))
  temporaryDirectories.push(directory)
  return new DiskPreviewCache(directory, maxBytes)
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(async (directory) => {
    await rm(directory, { recursive: true, force: true })
  }))
})

describe('DiskPreviewCache', () => {
  test('keeps two accounts in separate hashed cache directories', async () => {
    const cache = await createCache()

    await cache.set('account-a', 'media-1', 256, JPEG_DATA_URL)

    await expect(cache.get('account-a', 'media-1', 256)).resolves.toBe(JPEG_DATA_URL)
    await expect(cache.get('account-b', 'media-1', 256)).resolves.toBeUndefined()
  })

  test('evicts the least recently used preview when the limit is exceeded', async () => {
    const cache = await createCache(180)

    await cache.set('account-a', 'old', 256, LARGE_JPEG_DATA_URL)
    await cache.set('account-a', 'new', 256, LARGE_JPEG_DATA_URL)

    await expect(cache.get('account-a', 'old', 256)).resolves.toBeUndefined()
    await expect(cache.get('account-a', 'new', 256)).resolves.toBe(LARGE_JPEG_DATA_URL)
  })

  test('rejects non-image content without persisting it', async () => {
    const cache = await createCache()

    await cache.set('account-a', 'media-1', 256, 'data:text/plain;base64,SGVsbG8=')

    await expect(cache.get('account-a', 'media-1', 256)).resolves.toBeUndefined()
  })
})
