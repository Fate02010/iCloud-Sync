/**
 * FileWriter：将下载流原子写入本地文件，并处理同名冲突。
 *
 * 内容先经过同目录临时文件，写完并计算 SHA-256 后才 rename 为最终文件，
 * 因而不会将大视频完整保存在内存，也不会把中断下载暴露为完整文件。
 */

import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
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

export class FileWriter {
  private readonly logger: Logger

  constructor(options: FileWriterOptions) {
    this.logger = options.logger
  }

  async write(stream: NodeJS.ReadableStream, targetPath: string): Promise<WriteResult> {
    await mkdir(dirname(targetPath), { recursive: true })
    const temporaryPath = createTemporaryPath(targetPath)

    try {
      const { hash, bytesWritten } = await writeStreamToTemporaryFile(stream, temporaryPath)
      const finalPath = await this.resolveFinalPath(targetPath, hash)
      if (!finalPath) {
        await rm(temporaryPath, { force: true })
        this.logger.debug('file exists with same hash, skipping')
        return { path: targetPath, skipped: true, bytesWritten: 0, hash }
      }

      await rename(temporaryPath, finalPath)
      return { path: finalPath, skipped: false, bytesWritten, hash }
    } catch (error) {
      await rm(temporaryPath, { force: true })
      throw error
    }
  }

  private async resolveFinalPath(targetPath: string, hash: string): Promise<string | undefined> {
    if (!existsSync(targetPath)) {
      return targetPath
    }
    if (await computeFileHash(targetPath) === hash) {
      return undefined
    }
    return findAvailablePath(targetPath)
  }
}

async function writeStreamToTemporaryFile(
  stream: NodeJS.ReadableStream,
  temporaryPath: string,
): Promise<{ hash: string; bytesWritten: number }> {
  const hash = createHash('sha256')
  let bytesWritten = 0
  const hashingTransform = new Transform({
    transform(chunk: unknown, _encoding: BufferEncoding, callback: TransformCallback): void {
      const buffer = toBuffer(chunk)
      hash.update(buffer)
      bytesWritten += buffer.length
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

function createTemporaryPath(targetPath: string): string {
  const parsed = parse(targetPath)
  return join(dirname(targetPath), `.${parsed.base}.${randomUUID()}.partial`)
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
