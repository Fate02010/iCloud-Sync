import { describe, expect, test, vi } from 'vitest'
import { deletePhotosIndividually } from '@electron/modules/delete/delete-provider-adapter'

describe('deletePhotosIndividually', () => {
  test('maps provider outcomes to their exact input file ids', async () => {
    const provider = {
      deletePhotos: vi
        .fn()
        .mockResolvedValueOnce({ deleted: 1, failed: 0 })
        .mockResolvedValueOnce({ deleted: 0, failed: 1 }),
    }

    const result = await deletePhotosIndividually(provider, ['photo-a', 'photo-b'])

    expect(provider.deletePhotos).toHaveBeenNthCalledWith(1, ['photo-a'])
    expect(provider.deletePhotos).toHaveBeenNthCalledWith(2, ['photo-b'])
    expect(result).toEqual([
      { fileId: 'photo-a', success: true },
      { fileId: 'photo-b', success: false, error: 'delete:provider_failed' },
    ])
  })

  test('turns a provider exception into a failure for only that item', async () => {
    const provider = {
      deletePhotos: vi
        .fn()
        .mockRejectedValueOnce(new Error('not available'))
        .mockResolvedValueOnce({ deleted: 1, failed: 0 }),
    }

    const result = await deletePhotosIndividually(provider, ['photo-a', 'photo-b'])

    expect(result).toEqual([
      { fileId: 'photo-a', success: false, error: 'delete:provider_failed' },
      { fileId: 'photo-b', success: true },
    ])
  })
})
