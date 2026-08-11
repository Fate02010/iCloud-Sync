import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { Readable } from 'node:stream'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { FileWriter, recoverInterruptedReplacements } from '@electron/modules/download/file-writer'
import type { Logger } from '@electron/utils/logger'

function silentLogger(): Logger {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  }
}

function sha256(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex')
}

describe('FileWriter', () => {
  let tmpDir: string
  let writer: FileWriter

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-fw-'))
    writer = new FileWriter({ logger: silentLogger() })
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  test('writes stream content to target file', async () => {
    const content = Buffer.from('hello-icloud-photo')
    const target = join(tmpDir, 'photo.jpg')

    const result = await writer.write(Readable.from(content), target)

    expect(result.skipped).toBe(false)
    expect(result.bytesWritten).toBe(content.length)
    expect(result.hash).toBe(sha256(content))
    expect(existsSync(target)).toBe(true)
    expect(readFileSync(target)).toEqual(content)
  })

  test('streams through a sibling temporary file before atomically publishing', async () => {
    const target = join(tmpDir, 'large-video.mov')
    let continueStream: (() => void) | undefined
    const stream = Readable.from(
      (async function* () {
        yield Buffer.from('first-chunk')
        await new Promise<void>((resolve) => {
          continueStream = resolve
        })
        yield Buffer.from('second-chunk')
      })(),
    )

    const writing = writer.write(stream, target)

    await vi.waitFor(() => {
      expect(readdirSync(tmpDir).some((name) => name.includes('.partial'))).toBe(true)
    })
    expect(existsSync(target)).toBe(false)

    continueStream?.()
    await expect(writing).resolves.toMatchObject({ path: target, skipped: false })
    expect(readdirSync(tmpDir).some((name) => name.includes('.partial'))).toBe(false)
  })

  test('skips write when file exists with identical hash', async () => {
    const content = Buffer.from('same-content')
    const target = join(tmpDir, 'photo.jpg')
    writeFileSync(target, content)
    const originalMtime = statMtimeMs(target)

    const result = await writer.write(Readable.from(content), target)

    expect(result.skipped).toBe(true)
    expect(result.bytesWritten).toBe(0)
    expect(result.path).toBe(target)
    expect(readFileSync(target)).toEqual(content)
    // 文件未被覆写：mtime 不变
    expect(statMtimeMs(target)).toBe(originalMtime)
  })

  test('uses sequential suffix when file exists with different hash', async () => {
    const existing = Buffer.from('old-content')
    const downloaded = Buffer.from('new-content')
    const target = join(tmpDir, 'IMG_0001.HEIC')
    writeFileSync(target, existing)

    const result = await writer.write(Readable.from(downloaded), target)

    expect(result.skipped).toBe(false)
    expect(result.path).toBe(join(tmpDir, 'IMG_0001_1.HEIC'))
    expect(existsSync(result.path)).toBe(true)
    expect(readFileSync(result.path)).toEqual(downloaded)
    // 原文件保持不变
    expect(readFileSync(target)).toEqual(existing)
  })

  test('overwrites a different existing file in place without creating a suffix', async () => {
    const target = join(tmpDir, 'photo.jpg')
    writeFileSync(target, 'old-content')

    const result = await writer.write(Readable.from('new-content'), target, {
      stagingDirectory: join(tmpDir, 'staging'),
      overwrite: true,
    })

    expect(result.path).toBe(target)
    expect(readFileSync(target, 'utf8')).toBe('new-content')
    expect(existsSync(join(tmpDir, 'photo_1.jpg'))).toBe(false)
    expect(readdirSync(tmpDir).filter(name => /^photo_\d+\.jpg$/.test(name))).toEqual([])
  })

  test('increments suffix until available path found', async () => {
    const target = join(tmpDir, 'photo.jpg')
    writeFileSync(target, Buffer.from('a'))
    writeFileSync(join(tmpDir, 'photo_1.jpg'), Buffer.from('b'))
    writeFileSync(join(tmpDir, 'photo_2.jpg'), Buffer.from('c'))

    const result = await writer.write(Readable.from(Buffer.from('d')), target)

    expect(result.path).toBe(join(tmpDir, 'photo_3.jpg'))
    expect(existsSync(result.path)).toBe(true)
  })

  test('throws on disk error when parent path is a file', async () => {
    // 创建一个文件作为"父目录"路径——在其下创建子文件会失败
    const blocker = join(tmpDir, 'blocker')
    writeFileSync(blocker, 'i-am-a-file')
    const target = join(blocker, 'photo.jpg')

    await expect(
      writer.write(Readable.from(Buffer.from('x')), target),
    ).rejects.toThrow()
  })

  test('handles stream error and rejects', async () => {
    const target = join(tmpDir, 'photo.jpg')
    const failingStream = Readable.from(
      (async function* () {
        yield Buffer.from('partial')
        throw new Error('stream-broken')
      })(),
    )

    await expect(writer.write(failingStream, target)).rejects.toThrow('stream-broken')
  })

  test('reports cumulative progress and places sync temporary files in the requested staging directory', async () => {
    const target = join(tmpDir, 'nested', 'photo.jpg')
    const stagingDirectory = join(tmpDir, 'staging')
    const progress: number[] = []

    await writer.write(Readable.from([Buffer.from('one'), Buffer.from('two')]), target, {
      stagingDirectory,
      onProgress: bytes => progress.push(bytes),
    })

    expect(progress.at(-1)).toBe(6)
    expect(readdirSync(stagingDirectory).filter(name => name.endsWith('.partial'))).toEqual([])
    expect(readFileSync(target, 'utf8')).toBe('onetwo')
  })

  test('keeps a failed overwrite recoverable and restores the old file when replacement fails', async () => {
    const target = join(tmpDir, 'photo.jpg')
    const stagingDirectory = join(tmpDir, 'staging')
    writeFileSync(target, 'old')
    let moveCount = 0
    const failingRename = async (from: string, to: string): Promise<void> => {
      moveCount++
      if (moveCount === 2) throw new Error('rename failed')
      await import('node:fs/promises').then(fs => fs.rename(from, to))
    }

    await expect(writer.write(Readable.from('new'), target, {
      stagingDirectory,
      overwrite: true,
      rename: failingRename,
    })).rejects.toThrow('rename failed')
    expect(readFileSync(target, 'utf8')).toBe('old')
    expect(readdirSync(stagingDirectory).filter(name => name.endsWith('.backup'))).toEqual([])
  })

  test('recovers only writer replacement backups whose final destination is absent', async () => {
    const stagingDirectory = join(tmpDir, 'staging')
    const target = join(tmpDir, 'recovered.jpg')
    await import('node:fs/promises').then(fs => fs.mkdir(stagingDirectory, { recursive: true }))
    const backup = join(stagingDirectory, 'replace-test.backup')
    const manifest = join(stagingDirectory, 'replace-test.manifest.json')
    writeFileSync(backup, 'old')
    writeFileSync(manifest, JSON.stringify({ targetPath: target }))

    await recoverInterruptedReplacements(stagingDirectory)

    expect(readFileSync(target, 'utf8')).toBe('old')
    expect(existsSync(backup)).toBe(false)
  })
})

function statMtimeMs(path: string): number {
  return statSync(path).mtimeMs
}
