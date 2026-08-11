/**
 * PhotoService：照片浏览业务模块。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §3.2）：
 * - 索引优先：getPhotoList 先查本地索引；本地为空时从 provider 拉取并 upsert，再返回。
 * - 账号边界：所有 repo 调用第一个参数均为 accountId，禁止跨账号读写。
 * - 缩略图缓存：256px 预览按账号隔离持久化，命中返回 data URL；未命中拉取后写缓存。
 * - 刷新索引：refreshIndex 主动从 provider 重新拉取并 upsert，用于用户手动刷新场景。
 */

import type {
  Album,
  CloudLibrarySummary,
  PaginatedResult,
  PhotoDetail,
  PhotoListOptions,
  PhotoMetadata,
} from '@shared/ipc-types'
import type { ListOptions } from '@electron/database/repositories/photo-index-repo'
import {
  PhotoServiceOptions,
  toAlbum,
  toAlbumInput,
  toPhotoDetail,
  toPhotoIndexInput,
  toPhotoMetadata,
} from './photo-types'

const DEFAULT_PAGE_SIZE = 200

export class PhotoService {
  private readonly options: PhotoServiceOptions

  constructor(options: PhotoServiceOptions) {
    this.options = options
  }

  /**
   * 获取照片列表（分页）。
   * 本地索引为空时自动从 provider 拉取并 upsert，再返回最新结果。
   */
  async getPhotoList(
    accountId: string,
    options: PhotoListOptions,
  ): Promise<PaginatedResult<PhotoMetadata>> {
    if (this.options.coordinator) {
      const result = await this.options.coordinator.list(accountId, options)
      this.options.coordinator.startBackgroundScan?.(accountId)
      return result
    }
    const listOptions: ListOptions = {
      page: options.page,
      pageSize: options.pageSize || DEFAULT_PAGE_SIZE,
      type: options.type,
      albumId: options.albumId,
      year: options.year,
      month: options.month,
      dateFrom: options.dateFrom,
      dateTo: options.dateTo,
    }

    if (this.options.provider.getPhotoPage) {
      return await this.getRemotePage(accountId, options)
    }

    const local = this.options.photoRepo.list(accountId, listOptions)
    if (local.total === 0) {
      await this.refreshIndex(accountId)
      const refreshed = this.options.photoRepo.list(accountId, listOptions)
      return this.toPaginatedResult(refreshed)
    }
    return this.toPaginatedResult(local)
  }

  /** Starts an explicit full-library reconciliation while callers retain their current page. */
  async refreshCatalog(accountId: string): Promise<void> {
    if (this.options.coordinator?.refresh) {
      await this.options.coordinator.refresh(accountId)
      return
    }
    await this.refreshIndex(accountId)
  }

  /**
   * 获取相册列表。
   * 本地为空时从 provider 拉取并 upsert，再返回。
   */
  async getAlbums(accountId: string): Promise<Album[]> {
    const local = this.options.albumRepo.list(accountId)
    if (local.length === 0) {
      const albums = await this.options.provider.getAlbumList(accountId)
      for (const album of albums) {
        this.options.albumRepo.upsert(accountId, toAlbumInput(album))
      }
      return this.options.albumRepo.list(accountId).map(toAlbum)
    }
    return local.map(toAlbum)
  }

  getSummary(accountId: string): CloudLibrarySummary {
    return this.options.photoRepo.summary(accountId)
  }

  /**
   * 获取缩略图 data URL。
   * 固定请求 256px 预览；命中直接返回，未命中只调用 provider.getThumbnail。
   */
  async getThumbnail(accountId: string, photoId: string): Promise<string> {
    const cached = await this.options.previewCache.get(accountId, photoId, 256)
    if (cached !== undefined && isJpegDataUrl(cached)) return cached

    const buffer = await this.options.provider.getThumbnail(photoId)
    if (!isJpeg(buffer)) throw new Error('thumbnail response is not a JPEG')
    const dataUrl = `data:image/jpeg;base64,${buffer.toString('base64')}`
    await this.options.previewCache.set(accountId, photoId, 256, dataUrl)
    return dataUrl
  }

  /**
   * 获取照片详情；本地索引未命中抛错（业务上由调用方决定是否触发刷新）。
   */
  async getPhotoDetail(accountId: string, photoId: string): Promise<PhotoDetail> {
    const row = this.options.photoRepo.findById(accountId, photoId)
    if (!row) {
      throw new Error(`photo not found: ${photoId}`)
    }
    return toPhotoDetail(row)
  }

  /**
   * 刷新本地索引：从 provider 重新拉取元数据并 upsert。
   * 不返回数据；调用方应随后再次 getPhotoList 获取最新分页。
   */
  async refreshIndex(accountId: string): Promise<void> {
    const seenRemoteIds = new Set<string>()
    let page = 1

    while (true) {
      const photos = await this.options.provider.getPhotoList(accountId, {
        page,
        pageSize: DEFAULT_PAGE_SIZE,
        accountId,
      })
      let added = 0
      for (const photo of photos) {
        if (seenRemoteIds.has(photo.remoteId)) continue
        seenRemoteIds.add(photo.remoteId)
        this.options.photoRepo.upsert(accountId, toPhotoIndexInput(photo))
        added++
      }
      if (photos.length < DEFAULT_PAGE_SIZE || added === 0) return
      page++
    }
  }

  private async getRemotePage(accountId: string, options: PhotoListOptions): Promise<PaginatedResult<PhotoMetadata>> {
    const remotePage = await this.options.provider.getPhotoPage!(accountId, options)
    for (const photo of remotePage.items) {
      this.options.photoRepo.upsert(accountId, toPhotoIndexInput(photo))
    }
    const total = remotePage.hasMore
      ? options.page * options.pageSize + 1
      : (options.page - 1) * options.pageSize + remotePage.items.length
    return {
      items: remotePage.items,
      total,
      page: options.page,
      pageSize: options.pageSize,
      totalPages: Math.max(1, Math.ceil(total / options.pageSize)),
    }
  }

  private toPaginatedResult(
    row: PaginatedResult<import('@electron/database/repositories/photo-index-repo').PhotoIndexRow>,
  ): PaginatedResult<PhotoMetadata> {
    return {
      items: row.items.map(toPhotoMetadata),
      total: row.total,
      page: row.page,
      pageSize: row.pageSize,
      totalPages: row.totalPages,
    }
  }
}

function isJpeg(buffer: Buffer): boolean {
  return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
}

function isJpegDataUrl(value: string): boolean {
  const prefix = 'data:image/jpeg;base64,'
  if (!value.startsWith(prefix)) return false
  return isJpeg(Buffer.from(value.slice(prefix.length), 'base64'))
}
