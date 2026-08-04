/**
 * FileWriter：将下载流原子写入本地文件，并处理同名冲突。
 *
 * 内容先经过同目录临时文件，写完并计算 SHA-256 后才 rename 为最终文件，
 * 因而不会将大视频完整保存在内存，也不会把中断下载暴露为完整文件。
 */

import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { Transform, type TransformCallback } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { dirname, extname, join, parse } from 'node:path'
import type { Logger } from '@electron/utils/logger'

export interface WriteResult {
  path: string
  skipped: boolean
  bytesWritten: number
  hash: string
}

export interface FileWriterOptions {
  logger: Logger
}

export interface FileWriteOptions {
  stagingDirectory?: string
  overwrite?: boolean
  onProgress?: (bytesWritten: number) => void
  rename?: (from: string, to: string) => Promise<void>
}

export class FileWriter {
  private readonly logger: Logger

  constructor(options: FileWriterOptions) {
    this.logger = options.logger
  }

  async recoverInterruptedReplacements(stagingDirectory: string): Promise<void> {
    await recoverInterruptedReplacements(stagingDirectory)
  }

  async write(stream: NodeJS.ReadableStream, targetPath: string, options: FileWriteOptions = {}): Promise<WriteResult> {
    await mkdir(dirname(targetPath), { recursive: true })
    const stagingDirectory = options.stagingDirectory ?? dirname(targetPath)
    await mkdir(stagingDirectory, { recursive: true })
    const temporaryPath = createTemporaryPath(stagingDirectory, targetPath)

    try {
      const { hash, bytesWritten } = await writeStreamToTemporaryFile(stream, temporaryPath, options.onProgress)
      const finalPath = await this.resolveFinalPath(targetPath, hash, options.overwrite ?? false)
      if (!finalPath) {
        await rm(temporaryPath, { force: true })
        this.logger.debug('file exists with same hash, skipping')
        return { path: targetPath, skipped: true, bytesWritten: 0, hash }
      }

      if (options.overwrite && finalPath === targetPath && existsSync(targetPath)) {
        await this.replaceExistingFile(temporaryPath, targetPath, stagingDirectory, options.rename)
      } else {
        await (options.rename ?? rename)(temporaryPath, finalPath)
      }
      return { path: finalPath, skipped: false, bytesWritten, hash }
    } catch (error) {
      await rm(temporaryPath, { force: true })
      throw error
    }
  }

  private async resolveFinalPath(targetPath: string, hash: string, overwrite: boolean): Promise<string | undefined> {
    if (!existsSync(targetPath)) {
      return targetPath
    }
    if (await computeFileHash(targetPath) === hash) {
      return undefined
    }
    if (overwrite) return targetPath
    return findAvailablePath(targetPath)
  }

  private async replaceExistingFile(
    temporaryPath: string,
    targetPath: string,
    stagingDirectory: string,
    move?: FileWriteOptions['rename'],
  ): Promise<void> {
    const backupId = randomUUID()
    const backupPath = join(stagingDirectory, `replace-${backupId}.backup`)
    const manifestPath = join(stagingDirectory, `replace-${backupId}.manifest.json`)
    const moveFile = move ?? rename
    await moveFile(targetPath, backupPath)
    await writeFile(manifestPath, JSON.stringify({ targetPath }), { mode: 0o600 })
    try {
      await moveFile(temporaryPath, targetPath)
    } catch (error) {
      await rename(backupPath, targetPath).catch(() => undefined)
      await rm(manifestPath, { force: true })
      throw error
    }
    await rm(backupPath, { force: true })
    await rm(manifestPath, { force: true })
  }
}

async function writeStreamToTemporaryFile(
  stream: NodeJS.ReadableStream,
  temporaryPath: string,
  onProgress?: (bytesWritten: number) => void,
): Promise<{ hash: string; bytesWritten: number }> {
  const hash = createHash('sha256')
  let bytesWritten = 0
  const hashingTransform = new Transform({
    transform(chunk: unknown, _encoding: BufferEncoding, callback: TransformCallback): void {
      const buffer = toBuffer(chunk)
      hash.update(buffer)
      bytesWritten += buffer.length
      onProgress?.(bytesWritten)
      callback(null, buffer)
    },
  })

  await pipeline(stream, hashingTransform, createWriteStream(temporaryPath, { flags: 'wx' }))
  return { hash: hash.digest('hex'), bytesWritten }
}

function computeFileHash(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const input = createReadStream(filePath)
    input.on('data', (chunk: Buffer) => hash.update(chunk))
    input.once('error', reject)
    input.once('end', () => resolve(hash.digest('hex')))
  })
}

function toBuffer(chunk: unknown): Buffer {
  if (Buffer.isBuffer(chunk)) return chunk
  if (chunk instanceof Uint8Array) return Buffer.from(chunk)
  return Buffer.from(String(chunk))
}

function createTemporaryPath(stagingDirectory: string, targetPath: string): string {
  const parsed = parse(targetPath)
  return join(stagingDirectory, `.${parsed.base}.${randomUUID()}.partial`)
}

export async function recoverInterruptedReplacements(stagingDirectory: string): Promise<void> {
  let entries: string[]
  try {
    entries = await readdir(stagingDirectory)
  } catch {
    return
  }
  for (const entry of entries.filter(name => /^replace-[A-Za-z0-9-]+\.backup$/.test(name))) {
    const backupPath = join(stagingDirectory, entry)
    const manifestPath = `${backupPath.slice(0, -'.backup'.length)}.manifest.json`
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { targetPath?: unknown }
      if (typeof manifest.targetPath !== 'string' || !manifest.targetPath) {
        await rm(backupPath, { force: true })
      } else if (existsSync(manifest.targetPath)) {
        await rm(backupPath, { force: true })
      } else {
        await mkdir(dirname(manifest.targetPath), { recursive: true })
        await rename(backupPath, manifest.targetPath)
      }
      await rm(manifestPath, { force: true })
    } catch {
      // A malformed or partially written manifest is never allowed to affect arbitrary files.
      await rm(backupPath, { force: true })
      await rm(manifestPath, { force: true })
    }
  }
}

/** 从 basePath 查找第一个不存在的序号后缀路径。 */
function findAvailablePath(basePath: string): string {
  const dir = dirname(basePath)
  const ext = extname(basePath)
  const baseName = parse(basePath).name
  let index = 1
  while (existsSync(join(dir, `${baseName}_${index}${ext}`))) {
    index++
  }
  return join(dir, `${baseName}_${index}${ext}`)
}
