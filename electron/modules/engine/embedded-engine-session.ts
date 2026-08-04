import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { EncryptedSecretStore, SafeStorageLike } from '@electron/utils/keychain'

const SESSION_ARCHIVE_KEY = 'icloud-sync:embedded-engine-session'
const MAX_ARCHIVE_BYTES = 1024 * 1024
const SESSION_FILE_NAME = /^[A-Za-z0-9_.@-]+$/

interface SessionArchive {
  version: 1
  files: Array<{ name: string; content: string }>
}

export class EmbeddedEngineSessionStore {
  constructor(
    private readonly safeStorage: SafeStorageLike,
    private readonly secrets: EncryptedSecretStore,
    private readonly runtimeRoot: string,
  ) {}

  async createRuntimeDirectory(): Promise<string> {
    await mkdir(this.runtimeRoot, { recursive: true, mode: 0o700 })
    await chmod(this.runtimeRoot, 0o700)
    const directory = await mkdtemp(join(this.runtimeRoot, 'run-'))
    await chmod(directory, 0o700)
    const archive = this.loadArchive()
    if (!archive) return directory

    for (const file of archive.files) {
      await writeFile(join(directory, file.name), Buffer.from(file.content, 'base64'), { mode: 0o600 })
    }
    return directory
  }

  async archive(directory: string): Promise<void> {
    const files = await this.readArchiveFiles(directory)
    if (files.length === 0) return
    const plainText = JSON.stringify({ version: 1, files } satisfies SessionArchive)
    const encrypted = this.safeStorage.encryptString(plainText)
    this.secrets.set(SESSION_ARCHIVE_KEY, encrypted.toString('base64'))
  }

  async removeRuntimeDirectory(directory: string): Promise<void> {
    await rm(directory, { recursive: true, force: true })
  }

  async clear(): Promise<void> {
    this.secrets.delete(SESSION_ARCHIVE_KEY)
  }

  private loadArchive(): SessionArchive | null {
    const stored = this.secrets.get(SESSION_ARCHIVE_KEY)
    if (!stored) return null
    try {
      const value: unknown = JSON.parse(this.safeStorage.decryptString(Buffer.from(stored, 'base64')))
      if (!isSessionArchive(value)) return null
      return value
    } catch {
      return null
    }
  }

  private async readArchiveFiles(directory: string): Promise<SessionArchive['files']> {
    const entries = await readdir(directory, { withFileTypes: true })
    const files: SessionArchive['files'] = []
    let totalBytes = 0
    for (const entry of entries) {
      if (!entry.isFile() || !SESSION_FILE_NAME.test(entry.name)) continue
      const content = await readFile(join(directory, entry.name))
      totalBytes += content.byteLength
      if (totalBytes > MAX_ARCHIVE_BYTES) throw new Error('embedded engine session archive exceeds its size limit')
      files.push({ name: entry.name, content: content.toString('base64') })
    }
    return files
  }
}

function isSessionArchive(value: unknown): value is SessionArchive {
  if (!value || typeof value !== 'object') return false
  const record = value as { version?: unknown; files?: unknown }
  return record.version === 1 && Array.isArray(record.files) && record.files.every(file =>
    Boolean(file) && typeof file === 'object'
    && typeof (file as { name?: unknown }).name === 'string'
    && SESSION_FILE_NAME.test((file as { name: string }).name)
    && typeof (file as { content?: unknown }).content === 'string',
  )
}
