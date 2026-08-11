import type {
  CloudDeleteCapability,
  LocalMediaBatchResult,
  LocalMediaListOptions,
  LocalMediaProgress,
  LocalMediaStatus,
  LocalMediaSummary,
  LocalMediaItem,
  PaginatedResult,
} from '@shared/ipc-types'
import type { PhotoIndexRepository, PhotoIndexRow } from '@electron/database/repositories/photo-index-repo'
import type { DownloadEngine } from '@electron/modules/download/download-engine'
import type { DownloadDirectoryStructure } from '@electron/database/repositories/settings-repo'
import type { DeleteManager } from '@electron/modules/delete/delete-manager'

export interface LocalMediaFileGateway {
  inspect(path: string): Promise<LocalMediaStatus>
  trashItem(path: string): Promise<void>
  showItemInFolder(path: string): Promise<void>
}

export interface LocalMediaManagerDeps {
  photos: Pick<PhotoIndexRepository, 'findById' | 'listLocalMedia' | 'listDownloadedForVerification' | 'getLocalMediaSummary' | 'setLocalFileStatus' | 'clearLocalRecord'>
  files: LocalMediaFileGateway
  downloads: Pick<DownloadEngine, 'start'>
  cloudDelete: Pick<DeleteManager, 'execute'>
  getCloudDeleteCapability(accountId: string): Promise<CloudDeleteCapability>
  getDownloadTarget(accountId: string): { targetDir: string; directoryStructure: DownloadDirectoryStructure } | null
  now(): string
  onProgress(progress: LocalMediaProgress): void
  onComplete?(result: LocalMediaBatchResult): void
}

export interface LocalMediaManagerPort {
  list(accountId: string, options: LocalMediaListOptions): Promise<PaginatedResult<LocalMediaItem>>
  summary(accountId: string): Promise<LocalMediaSummary>
  scan(accountId: string, fileIds?: string[]): Promise<LocalMediaBatchResult>
  redownload(accountId: string, fileIds: string[]): Promise<{ taskId: string }>
  clearRecords(accountId: string, fileIds: string[]): Promise<LocalMediaBatchResult>
  trash(accountId: string, fileIds: string[]): Promise<LocalMediaBatchResult>
  deleteBoth(accountId: string, fileIds: string[], confirmation: string): Promise<LocalMediaBatchResult>
  showInFolder(accountId: string, fileId: string): Promise<void>
  capabilities(accountId: string): Promise<CloudDeleteCapability>
}

export class LocalMediaError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
    this.name = 'LocalMediaError'
  }
}

export function toLocalMediaItem(row: PhotoIndexRow): LocalMediaItem {
  if (!row.localPath) {
    throw new LocalMediaError('local-media:file_not_managed', `local media has no managed path: ${row.id}`)
  }
  return {
    id: row.id,
    remoteId: row.remoteId,
    filename: row.filename,
    fileType: row.fileType,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
    width: row.width ?? 0,
    height: row.height ?? 0,
    takenAt: row.takenAt ?? '',
    albumId: row.albumId ?? undefined,
    downloaded: row.downloaded,
    localPath: row.localPath,
    localFileStatus: row.localFileStatus,
    localCheckedAt: row.localCheckedAt,
  }
}
