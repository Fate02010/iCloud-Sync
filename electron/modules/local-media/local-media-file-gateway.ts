import { lstat as defaultLstat } from 'node:fs/promises'
import { shell as defaultShell } from 'electron'
import type { LocalMediaFileGateway } from './local-media-types'
import type { LocalMediaStatus } from '@shared/ipc-types'

interface FileStats {
  isFile(): boolean
}

interface FileSystemShell {
  trashItem(path: string): Promise<void>
  showItemInFolder(path: string): void
}

interface LocalMediaFileGatewayDeps {
  lstat?: (path: string) => Promise<FileStats>
  shell?: FileSystemShell
}

export function createLocalMediaFileGateway(
  deps: LocalMediaFileGatewayDeps = {},
): LocalMediaFileGateway {
  const lstat = deps.lstat ?? defaultLstat
  const systemShell = deps.shell ?? defaultShell

  return {
    async inspect(path: string): Promise<LocalMediaStatus> {
      try {
        const stats = await lstat(path)
        return stats.isFile() ? 'available' : 'missing'
      } catch {
        return 'missing'
      }
    },
    trashItem(path: string): Promise<void> {
      return systemShell.trashItem(path)
    },
    async showItemInFolder(path: string): Promise<void> {
      systemShell.showItemInFolder(path)
    },
  }
}
