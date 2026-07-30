/**
 * FileWriter：将下载流写入本地文件，处理文件名冲突。
 *
 * 冲突处理流程（对齐 docs/详细功能设计文档.md §5.5）：
 * 1. 收集流到内存 Buffer
 * 2. 计算 SHA-256
 * 3. 若目标文件已存在：
 *    a. 计算已有文件 SHA-256
 *    b. hash 相同 → 跳过（返回 skipped=true）
 *    c. hash 不同 → 查找序号后缀路径（name_1.ext, name_2.ext, ...）
 * 4. 写入最终路径
 *
 * 不记录文件内容、hash 或完整路径到日志；logger 仅用于调试级消息。
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, extname, join, parse } from 'node:path'
import type { Logger } from '@electron/utils/logger'

export interface WriteResult {
  /** 最终写入路径（可能与入参 targetPath 不同，当发生 hash 冲突时使用序号后缀）。 */
  path: string
  /** true 表示文件已存在且 hash 一致，未实际写入。 */
  skipped: boolean
  /** 实际写入字节数；skipped 时为 0。 */
  bytesWritten: number
  /** 下载内容的 SHA-256 十六进制摘要。 */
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

  /**
   * 将流写入目标路径；处理文件名冲突。
   * 流错误（emit 'error'）会被传播为 rejection。
   */
  async write(
    stream: NodeJS.ReadableStream,
    targetPath: string,
  ): Promise<WriteResult> {
    const content = await collectStream(stream)
    const hash = createHash('sha256').update(content).digest('hex')

    if (existsSync(targetPath)) {
      const existingHash = this.computeFileHash(targetPath)
      if (existingHash === hash) {
        this.logger.debug('file exists with same hash, skipping')
        return { path: targetPath, skipped: true, bytesWritten: 0, hash }
      }
      const newPath = findAvailablePath(targetPath)
      await this.writeBuffer(content, newPath)
      return { path: newPath, skipped: false, bytesWritten: content.length, hash }
    }

    await this.writeBuffer(content, targetPath)
    return { path: targetPath, skipped: false, bytesWritten: content.length, hash }
  }

  private computeFileHash(filePath: string): string {
    const content = readFileSync(filePath)
    return createHash('sha256').update(content).digest('hex')
  }

  private async writeBuffer(content: Buffer, targetPath: string): Promise<void> {
    await mkdir(dirname(targetPath), { recursive: true })
    await writeFile(targetPath, content)
  }
}

/** 收集流全部数据为单个 Buffer；流错误时 reject。 */
function collectStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    const onData = (chunk: unknown): void => {
      if (Buffer.isBuffer(chunk)) {
        chunks.push(chunk)
      } else if (chunk instanceof Uint8Array) {
        chunks.push(Buffer.from(chunk))
      } else {
        chunks.push(Buffer.from(String(chunk)))
      }
    }
    const onEnd = (): void => {
      cleanup()
      resolve(Buffer.concat(chunks))
    }
    const onError = (err: Error): void => {
      cleanup()
      reject(err)
    }
    const cleanup = (): void => {
      stream.removeListener('data', onData)
      stream.removeListener('end', onEnd)
      stream.removeListener('error', onError)
    }
    stream.on('data', onData)
    stream.on('end', onEnd)
    stream.on('error', onError)
  })
}

/** 从 basePath 查找第一个不存在的序号后缀路径。 */
function findAvailablePath(basePath: string): string {
  const dir = dirname(basePath)
  const ext = extname(basePath)
  const baseName = parse(basePath).name
  let i = 1
  while (existsSync(join(dir, `${baseName}_${i}${ext}`))) {
    i++
  }
  return join(dir, `${baseName}_${i}${ext}`)
}
