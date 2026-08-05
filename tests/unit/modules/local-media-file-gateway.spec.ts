import { describe, expect, test, vi } from 'vitest'
import { createLocalMediaFileGateway } from '@electron/modules/local-media/local-media-file-gateway'

describe('LocalMediaFileGateway', () => {
  test('returns available only for ordinary files', async () => {
    const gateway = createLocalMediaFileGateway({
      lstat: vi.fn(async () => ({ isFile: () => true })),
      shell: { trashItem: vi.fn(), showItemInFolder: vi.fn() },
    })

    await expect(gateway.inspect('/managed/a.jpg')).resolves.toBe('available')
  })

  test('returns missing for inaccessible paths and directories', async () => {
    const lstat = vi.fn()
      .mockRejectedValueOnce(new Error('EACCES'))
      .mockResolvedValueOnce({ isFile: () => false })
    const gateway = createLocalMediaFileGateway({
      lstat,
      shell: { trashItem: vi.fn(), showItemInFolder: vi.fn() },
    })

    await expect(gateway.inspect('/managed/denied.jpg')).resolves.toBe('missing')
    await expect(gateway.inspect('/managed/folder')).resolves.toBe('missing')
  })

  test('delegates recycle bin and show-in-folder operations without unlinking', async () => {
    const shell = { trashItem: vi.fn(async () => {}), showItemInFolder: vi.fn() }
    const gateway = createLocalMediaFileGateway({ shell })

    await gateway.trashItem('/managed/a.jpg')
    await gateway.showItemInFolder('/managed/a.jpg')

    expect(shell.trashItem).toHaveBeenCalledWith('/managed/a.jpg')
    expect(shell.showItemInFolder).toHaveBeenCalledWith('/managed/a.jpg')
  })
})
