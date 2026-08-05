/**
 * PhotoService 模块的类型契约与映射函数。
 *
 * - PhotoService 依赖仓库与 provider 的最小方法集（Pick），便于测试注入 mock。
 * - PhotoMetadata / PhotoIndexRow / Album 之间的映射集中在 toXxx 函数中，
 *   避免 service 内散落字段转换逻辑。
 * - PhotoFilter 供 photo-store 与 service 共享筛选条件。
 */

import type {
  Album,
  PhotoDetail,
  PhotoMetadata,
} from '@shared/ipc-types'
import type { ICloudProvider } from '@electron/platform/icloud-provider'
import type {
  PhotoIndexRepository,
  PhotoIndexRow,
  PhotoIndexInput,
} from '@electron/database/repositories/photo-index-repo'
import type {
  AlbumRepository,
  AlbumRow,
  AlbumInput,
} from '@electron/database/repositories/album-repo'
import type { PreviewCache } from '@electron/utils/preview-cache'

export interface CatalogSnapshot {
  status: 'idle' | 'locating' | 'partial' | 'scanning' | 'paused' | 'failed' | 'complete'
  strategy: 'local' | 'native-date-range' | 'ranked-date-seek' | 'sequential'
  scope: string
  indexedCount: number
  scannedCount: number
  totalCount?: number
  updatedAt?: string
  errorCode?: string
}

export interface PhotoListResult {
  items: PhotoMetadata[]
  total: number
  page: number
  pageSize: number
  totalPages: number
  nextCursor?: string
  indexedTotal: number
  completeness: 'complete' | 'partial'
  source: 'local' | 'cold-start' | 'targeted'
  catalog: CatalogSnapshot
}

/** 照片筛选条件；与 PhotoListOptions 的非分页字段对齐。 */
export interface PhotoFilter {
  type?: 'photo' | 'video'
  albumId?: string
  year?: number
  month?: number
}

/** PhotoService 构造依赖；以接口形式约束，便于在测试中注入 mock。 */
export interface PhotoServiceOptions {
  photoRepo: Pick<PhotoIndexRepository, 'upsert' | 'list' | 'findById' | 'findByRemoteId' | 'summary'>
  albumRepo: Pick<AlbumRepository, 'upsert' | 'list'>
  provider: Pick<ICloudProvider, 'getPhotoList' | 'getPhotoPage' | 'getAlbumList' | 'getThumbnail'>
  previewCache: PreviewCache
  coordinator?: {
    list(accountId: string, options: import('@shared/ipc-types').PhotoListOptions): Promise<PhotoListResult>
  }
}

/** 远端 PhotoMetadata → 本地 PhotoIndexInput（用于 upsert）。 */
export function toPhotoIndexInput(photo: PhotoMetadata): PhotoIndexInput {
  return {
    id: photo.id,
    remoteId: photo.remoteId,
    filename: photo.filename,
    fileType: photo.fileType,
    mimeType: photo.mimeType,
    fileSize: photo.fileSize,
    width: photo.width,
    height: photo.height,
    takenAt: photo.takenAt,
    albumId: photo.albumId ?? null,
    localPath: photo.localPath ?? null,
    downloaded: photo.downloaded,
  }
}

/** 本地 PhotoIndexRow → 渲染进程 PhotoMetadata。 */
export function toPhotoMetadata(row: PhotoIndexRow): PhotoMetadata {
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
    localPath: row.localPath ?? undefined,
  }
}

/** 本地 PhotoIndexRow → PhotoDetail（含 checksum 与 thumbnailUrl 占位）。 */
export function toPhotoDetail(row: PhotoIndexRow): PhotoDetail {
  return {
    ...toPhotoMetadata(row),
    checksum: row.checksum ?? '',
    thumbnailUrl: '',
  }
}

/** 远端 Album → 本地 AlbumInput（用于 upsert）。 */
export function toAlbumInput(album: Album): AlbumInput {
  return {
    id: album.id,
    remoteId: album.remoteId,
    name: album.name,
    photoCount: album.photoCount,
    source: album.source,
  }
}

/** 本地 AlbumRow → 渲染进程 Album。 */
export function toAlbum(row: AlbumRow): Album {
  return {
    id: row.id,
    remoteId: row.remoteId,
    name: row.name,
    photoCount: row.photoCount,
    source: row.source,
  }
}
