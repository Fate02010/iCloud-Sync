import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Buffer } from 'node:buffer'
import { DEFAULT_PREVIEW_CACHE_MAX_MB } from '@shared/constants'

const BYTES_PER_MB = 1024 * 1024
const INDEX_FILE_NAME = 'index.json'

interface PreviewCacheEntry {
  keyHash: string
  accountHash: string
  bytes: number
  lastUsedAt: number
}

interface PreviewCacheManifest {
  entries: PreviewCacheEntry[]
}

export interface PreviewCache {
  get(accountId: string, mediaId: string, size?: number): Promise<string | undefined>
  set(accountId: string, mediaId: string, size: number, dataUrl: string): Promise<void>
  clear(accountId?: string): Promise<void>
  setMaxBytes(maxBytes: number): Promise<void>
}

export class DiskPreviewCache implements PreviewCache {
  private maxBytes: number
  private operation = Promise.resolve()

  constructor(
    private readonly rootDirectory: string,
    maxBytes = DEFAULT_PREVIEW_CACHE_MAX_MB * BYTES_PER_MB,
  ) {
    this.maxBytes = maxBytes
  }

  async get(accountId: string, mediaId: string, size = 256): Promise<string | undefined> {
    return await this.runExclusive(async () => {
      try {
        const accountHash = hash(accountId)
        const keyHash = hash(`${accountId}:${mediaId}:${size}`)
        const manifest = await this.readManifest()
        const entry = manifest.entries.find((candidate) => (
          candidate.accountHash === accountHash && candidate.keyHash === keyHash
        ))
        if (!entry) return undefined

        const dataUrl = await readFile(this.filePath(accountHash, keyHash), 'utf8')
        if (!isImageDataUrl(dataUrl)) {
          await this.removeEntry(manifest, entry)
          return undefined
        }

        entry.lastUsedAt = Date.now()
        await this.writeManifest(manifest)
        return dataUrl
      } catch {
        return undefined
      }
    })
  }

  async set(accountId: string, mediaId: string, size: number, dataUrl: string): Promise<void> {
    if (!isImageDataUrl(dataUrl)) return

    await this.runExclusive(async () => {
      try {
        const bytes = Buffer.byteLength(dataUrl, 'utf8')
        if (bytes > this.maxBytes) return

        const accountHash = hash(accountId)
        const keyHash = hash(`${accountId}:${mediaId}:${size}`)
        const manifest = await this.readManifest()
        const existing = manifest.entries.find((candidate) => candidate.keyHash === keyHash)
        if (existing) await this.removeEntry(manifest, existing)

        await mkdir(join(this.rootDirectory, accountHash), { recursive: true, mode: 0o700 })
        await writeFile(this.filePath(accountHash, keyHash), dataUrl, { encoding: 'utf8', mode: 0o600 })
        manifest.entries.push({ keyHash, accountHash, bytes, lastUsedAt: Date.now() })
        await this.evict(manifest)
        await this.writeManifest(manifest)
      } catch {
        // Cache failures must not affect the online thumbnail request.
      }
    })
  }

  async clear(accountId?: string): Promise<void> {
    await this.runExclusive(async () => {
      try {
        if (!accountId) {
          await rm(this.rootDirectory, { recursive: true, force: true })
          return
        }

        const accountHash = hash(accountId)
        const manifest = await this.readManifest()
        const entries = manifest.entries.filter((entry) => entry.accountHash === accountHash)
        await Promise.all(entries.map(async (entry) => {
          await unlink(this.filePath(accountHash, entry.keyHash)).catch(() => undefined)
        }))
        manifest.entries = manifest.entries.filter((entry) => entry.accountHash !== accountHash)
        await rm(join(this.rootDirectory, accountHash), { recursive: true, force: true })
        await this.writeManifest(manifest)
      } catch {
        // Clearing a cache is best-effort and must not interrupt the application.
      }
    })
  }

  async setMaxBytes(maxBytes: number): Promise<void> {
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) return

    await this.runExclusive(async () => {
      try {
        this.maxBytes = maxBytes
        const manifest = await this.readManifest()
        await this.evict(manifest)
        await this.writeManifest(manifest)
      } catch {
        // A capacity update is best-effort; callers can continue requesting previews.
      }
    })
  }

  private async runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.operation.then(operation, operation)
    this.operation = next.then(() => undefined, () => undefined)
    return await next
  }

  private async readManifest(): Promise<PreviewCacheManifest> {
    try {
      const content = await readFile(join(this.rootDirectory, INDEX_FILE_NAME), 'utf8')
      return parseManifest(content)
    } catch {
      return { entries: [] }
    }
  }

  private async writeManifest(manifest: PreviewCacheManifest): Promise<void> {
    await mkdir(this.rootDirectory, { recursive: true, mode: 0o700 })
    await writeFile(join(this.rootDirectory, INDEX_FILE_NAME), JSON.stringify(manifest), {
      encoding: 'utf8',
      mode: 0o600,
    })
  }

  private async removeEntry(manifest: PreviewCacheManifest, entry: PreviewCacheEntry): Promise<void> {
    manifest.entries = manifest.entries.filter((candidate) => candidate.keyHash !== entry.keyHash)
    await unlink(this.filePath(entry.accountHash, entry.keyHash)).catch(() => undefined)
    await this.writeManifest(manifest)
  }

  private async evict(manifest: PreviewCacheManifest): Promise<void> {
    let totalBytes = manifest.entries.reduce((total, entry) => total + entry.bytes, 0)
    const sortedEntries = [...manifest.entries].sort((left, right) => left.lastUsedAt - right.lastUsedAt)

    for (const entry of sortedEntries) {
      if (totalBytes <= this.maxBytes) break
      totalBytes -= entry.bytes
      manifest.entries = manifest.entries.filter((candidate) => candidate.keyHash !== entry.keyHash)
      await unlink(this.filePath(entry.accountHash, entry.keyHash)).catch(() => undefined)
    }
  }

  private filePath(accountHash: string, keyHash: string): string {
    return join(this.rootDirectory, accountHash, `${keyHash}.preview`)
  }
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function isImageDataUrl(value: string): boolean {
  return /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i.test(value)
}

function parseManifest(value: string): PreviewCacheManifest {
  try {
    const parsed: unknown = JSON.parse(value)
    if (!isManifest(parsed)) return { entries: [] }
    return parsed
  } catch {
    return { entries: [] }
  }
}

function isManifest(value: unknown): value is PreviewCacheManifest {
  if (!value || typeof value !== 'object' || !('entries' in value)) return false
  return Array.isArray(value.entries) && value.entries.every(isEntry)
}

function isEntry(value: unknown): value is PreviewCacheEntry {
  if (!value || typeof value !== 'object') return false
  return (
    'keyHash' in value && typeof value.keyHash === 'string'
    && 'accountHash' in value && typeof value.accountHash === 'string'
    && 'bytes' in value && typeof value.bytes === 'number'
    && 'lastUsedAt' in value && typeof value.lastUsedAt === 'number'
  )
}
