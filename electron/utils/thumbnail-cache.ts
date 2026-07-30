/**
 * ThumbnailCache：缩略图 LRU 缓存。
 *
 * - key 由调用方组合（PhotoService 使用 `${accountId}:${photoId}`），保证账号边界。
 * - value 为 base64 data URL 字符串，可直接用于 <img src>。
 * - 容量按字节数控制，默认上限 THUMBNAIL_CACHE_MAX_MB（500MB）。
 * - Map 保持插入顺序，作为 LRU 淘汰依据：get 时移到末尾，set 时从头部淘汰。
 */

import { Buffer } from 'node:buffer'
import { THUMBNAIL_CACHE_MAX_MB } from '@shared/constants'

const BYTES_PER_MB = 1024 * 1024

export class ThumbnailCache {
  private readonly entries = new Map<string, string>()
  private readonly sizes = new Map<string, number>()
  private totalBytes = 0
  private readonly maxBytes: number

  constructor(maxBytes?: number) {
    this.maxBytes = maxBytes ?? THUMBNAIL_CACHE_MAX_MB * BYTES_PER_MB
  }

  /** 命中返回 data URL，未命中返回 undefined；命中时把条目移到末尾（最近使用）。 */
  get(key: string): string | undefined {
    if (!this.entries.has(key)) return undefined
    const value = this.entries.get(key) as string
    this.entries.delete(key)
    this.entries.set(key, value)
    return value
  }

  /** 写入缓存；如超出容量上限，按 LRU 顺序淘汰最旧条目。 */
  set(key: string, dataUrl: string): void {
    const size = Buffer.byteLength(dataUrl, 'utf8')

    const existingSize = this.sizes.get(key)
    if (existingSize !== undefined) {
      this.totalBytes -= existingSize
      this.entries.delete(key)
      this.sizes.delete(key)
    }

    while (this.totalBytes + size > this.maxBytes && this.entries.size > 0) {
      const oldestKey = this.entries.keys().next().value
      if (oldestKey === undefined) break
      const oldestSize = this.sizes.get(oldestKey) as number
      this.totalBytes -= oldestSize
      this.entries.delete(oldestKey)
      this.sizes.delete(oldestKey)
    }

    this.entries.set(key, dataUrl)
    this.sizes.set(key, size)
    this.totalBytes += size
  }

  has(key: string): boolean {
    return this.entries.has(key)
  }

  clear(): void {
    this.entries.clear()
    this.sizes.clear()
    this.totalBytes = 0
  }

  get bytes(): number {
    return this.totalBytes
  }

  get size(): number {
    return this.entries.size
  }
}
