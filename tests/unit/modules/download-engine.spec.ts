import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { Readable, PassThrough } from 'node:stream'
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
  mkdirSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { DownloadEngine } from '@electron/modules/download/download-engine'
import type {
  DownloadStore,
  PhotoMetadataSource,
  AccountSource,
  SystemServicePort,
} from '@electron/modules/download/download-types'
import type { PhotoIndexRow } from '@electron/database/repositories/photo-index-repo'
import type { DownloadTaskRow, DownloadItemRow } from '@electron/database/repositories/download-history-repo'
import type { DownloadResult } from '@shared/ipc-types'
import {
  DEFAULT_CONCURRENCY,
  MIN_CONCURRENCY,
  MAX_CONCURRENCY,
  MAX_RETRY_ATTEMPTS,
  RETRY_BACKOFF_BASE_MS,
  PROGRESS_THROTTLE_MS,
} from '@shared/constants'

const ACCOUNT_ID = 'acc-1'
const APPLE_ID = 'user@icloud.com'

function silentLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  }
}

function makePhoto(overrides: Partial<PhotoIndexRow> = {}): PhotoIndexRow {
  return {
    id: 'p1',
    accountId: ACCOUNT_ID,
    remoteId: 'r1',
    filename: 'IMG_0001.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 100,
    width: 100,
    height: 100,
    takenAt: '2024-01-15T10:00:00.000Z',
    albumId: null,
    localPath: null,
    checksum: null,
    downloaded: false,
    localFileStatus: 'unknown',
    localCheckedAt: null,
    remoteDeleted: false,
    remoteDeletedAt: null,
    createdAt: '',
    updatedAt: '',
    ...overrides,
  }
}

function makeTask(overrides: Partial<DownloadTaskRow> = {}): DownloadTaskRow {
  return {
    id: 'task-1',
    accountId: ACCOUNT_ID,
    totalFiles: 1,
    completedFiles: 0,
    failedFiles: 0,
    totalBytes: 100,
    downloadedBytes: 0,
    targetDir: '/tmp',
    directoryStructure: 'year-month',
    status: 'running',
    createdAt: '',
    updatedAt: '',
    ...overrides,
  }
}

function makeItem(overrides: Partial<DownloadItemRow> = {}): DownloadItemRow {
  return {
    id: 'item-1',
    taskId: 'task-1',
    photoIndexId: 'p1',
    status: 'pending',
    retryCount: 0,
    errorMessage: null,
    localPath: null,
    createdAt: '',
    updatedAt: '',
    ...overrides,
  }
}

function createMockStore(overrides: Partial<DownloadStore> = {}): DownloadStore {
  return {
    createTask: vi.fn(),
    getTask: vi.fn(),
    updateTaskStatus: vi.fn(),
    updateTaskProgress: vi.fn(),
    addItem: vi.fn(),
    listItems: vi.fn().mockReturnValue([]),
    updateItem: vi.fn(),
    listUnfinishedTasks: vi.fn().mockReturnValue([]),
    ...overrides,
  }
}

function createMockPhotoSource(
  photos: Record<string, PhotoIndexRow> = {},
): PhotoMetadataSource {
  return {
    findById: vi.fn((_accountId: string, photoId: string) => photos[photoId]),
    markDownloaded: vi.fn(),
  }
}

function createMockAccountSource(appleId: string = APPLE_ID): AccountSource {
  return {
    findById: vi.fn(() => ({
      id: ACCOUNT_ID,
      appleId,
      displayName: null,
      avatarUrl: null,
      status: 1,
      createdAt: '',
      updatedAt: '',
    })),
  }
}

function createMockSystemService(
  options: { free?: number; writableThrows?: Error } = {},
): SystemServicePort {
  const free = options.free ?? 1_000_000_000
  return {
    assertWritable: vi.fn(() => {
      if (options.writableThrows) throw options.writableThrows
    }),
    getDiskSpace: vi.fn(async () => ({
      total: free * 2,
      free,
      used: free,
    })),
  }
}

function createMockProvider() {
  return {
    downloadOriginal: vi.fn(async () => Readable.from(Buffer.from('default-content'))),
  }
}

interface CreateEngineOverrides {
  store?: DownloadStore
  photoSource?: PhotoMetadataSource
  accountSource?: AccountSource
  provider?: ReturnType<typeof createMockProvider>
  systemService?: SystemServicePort
  concurrency?: number
  onProgress?: (p: import('@shared/ipc-types').DownloadProgress) => void
  onError?: (e: import('@shared/ipc-types').DownloadError) => void
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  generateId?: () => string
}

function createEngine(overrides: CreateEngineOverrides = {}) {
  const store = overrides.store ?? createMockStore()
  const photoSource =
    overrides.photoSource ??
    createMockPhotoSource({ p1: makePhoto({ id: 'p1' }) })
  const accountSource = overrides.accountSource ?? createMockAccountSource()
  const provider = overrides.provider ?? createMockProvider()
  const systemService = overrides.systemService ?? createMockSystemService()

  let resolveComplete!: (result: DownloadResult) => void
  const complete = new Promise<DownloadResult>((r) => {
    resolveComplete = r
  })

  const engine = new DownloadEngine({
    store,
    photoSource,
    accountSource,
    provider,
    systemService,
    logger: silentLogger(),
    concurrency: overrides.concurrency,
    onProgress: overrides.onProgress,
    onComplete: (result: DownloadResult) => resolveComplete(result),
    onError: overrides.onError,
    now: overrides.now,
    sleep: overrides.sleep,
    generateId: overrides.generateId,
  })

  return { engine, store, photoSource, accountSource, provider, systemService, complete }
}

function flushPromises(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

function expectedPhotoPath(
  targetDir: string,
  appleId: string,
  filename: string,
  takenAt: string,
): string {
  const date = new Date(takenAt)
  const year = date.getUTCFullYear().toString()
  const month = (date.getUTCMonth() + 1).toString().padStart(2, '0')
  return join(targetDir, appleId, year, month, filename)
}

describe('DownloadEngine.start validation', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-eng-'))
  })
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }))

  test('checks directory writable before creating task', async () => {
    const systemService = createMockSystemService({
      writableThrows: new Error('EACCES'),
    })
    const { engine, store } = createEngine({ systemService })

    await expect(engine.start(ACCOUNT_ID, ['p1'], tmpDir)).rejects.toThrow('EACCES')
    expect(store.createTask).not.toHaveBeenCalled()
  })

  test('checks disk space and rejects when insufficient', async () => {
    const systemService = createMockSystemService({ free: 10 })
    const photoSource = createMockPhotoSource({
      p1: makePhoto({ id: 'p1', fileSize: 1000 }),
    })
    const { engine, store } = createEngine({ systemService, photoSource })

    await expect(engine.start(ACCOUNT_ID, ['p1'], tmpDir)).rejects.toThrow(/disk/i)
    expect(store.createTask).not.toHaveBeenCalled()
  })

  test('creates task and items when validation passes', async () => {
    const { engine, store } = createEngine()
    const taskId = await engine.start(ACCOUNT_ID, ['p1'], tmpDir)

    expect(taskId).toBeTruthy()
    expect(store.createTask).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({ targetDir: tmpDir, status: 'running' }),
    )
    expect(store.addItem).toHaveBeenCalledWith(
      ACCOUNT_ID,
      taskId,
      expect.objectContaining({ photoIndexId: 'p1' }),
    )
  })

  test('counts and queues one item per remote identity', async () => {
    const photoSource = createMockPhotoSource({
      p1: makePhoto({ id: 'p1', remoteId: 'remote-1', fileSize: 100 }),
      p2: makePhoto({ id: 'p2', remoteId: 'remote-1', fileSize: 100 }),
      p3: makePhoto({ id: 'p3', remoteId: 'remote-2', fileSize: 200 }),
    })
    const { engine, store, complete } = createEngine({ photoSource })

    await engine.start(ACCOUNT_ID, ['p1', 'p1', 'p2', 'p3'], tmpDir)
    await complete

    expect(store.createTask).toHaveBeenCalledWith(ACCOUNT_ID, expect.objectContaining({
      totalFiles: 2,
      totalBytes: 300,
    }))
    expect(store.addItem).toHaveBeenCalledTimes(2)
    expect(store.addItem).toHaveBeenNthCalledWith(1, ACCOUNT_ID, expect.any(String), expect.objectContaining({ photoIndexId: 'p1' }))
    expect(store.addItem).toHaveBeenNthCalledWith(2, ACCOUNT_ID, expect.any(String), expect.objectContaining({ photoIndexId: 'p3' }))
  })
})

describe('DownloadEngine directory structure', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-dir-'))
  })
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }))

  test('writes files to {target}/{appleId}/{YYYY}/{MM}/ structure', async () => {
    const photo = makePhoto({
      id: 'p1',
      filename: 'IMG_0001.jpg',
      takenAt: '2024-03-15T10:00:00.000Z',
    })
    const photoSource = createMockPhotoSource({ p1: photo })
    const provider = createMockProvider()
    provider.downloadOriginal.mockResolvedValue(
      Readable.from(Buffer.from('photo-bytes')),
    )
    const { engine, complete } = createEngine({ photoSource, provider })

    await engine.start(ACCOUNT_ID, ['p1'], tmpDir)
    await complete

    const expected = expectedPhotoPath(tmpDir, APPLE_ID, 'IMG_0001.jpg', photo.takenAt!)
    expect(existsSync(expected)).toBe(true)
    expect(readFileSync(expected).toString()).toBe('photo-bytes')
  })

  test('uses UTC year and month from takenAt', async () => {
    // 2024-12-31T23:30:00Z → 2024/12
    const photo = makePhoto({
      id: 'p1',
      filename: 'late.jpg',
      takenAt: '2024-12-31T23:30:00.000Z',
    })
    const photoSource = createMockPhotoSource({ p1: photo })
    const provider = createMockProvider()
    provider.downloadOriginal.mockResolvedValue(
      Readable.from(Buffer.from('x')),
    )
    const { engine, complete } = createEngine({ photoSource, provider })

    await engine.start(ACCOUNT_ID, ['p1'], tmpDir)
    await complete

    expect(existsSync(join(tmpDir, APPLE_ID, '2024', '12', 'late.jpg'))).toBe(true)
  })

  test('honors flat layout and prevents filenames from escaping the target directory', async () => {
    const photo = makePhoto({
      id: 'p1',
      filename: '../../../../outside.jpg',
      takenAt: '2024-03-15T10:00:00.000Z',
    })
    const provider = createMockProvider()
    provider.downloadOriginal.mockResolvedValue(Readable.from(Buffer.from('photo-bytes')))
    const { engine, complete } = createEngine({
      photoSource: createMockPhotoSource({ p1: photo }),
      provider,
    })

    await engine.start(ACCOUNT_ID, ['p1'], tmpDir, 'flat')
    await complete

    expect(existsSync(join(tmpDir, APPLE_ID, 'outside.jpg'))).toBe(true)
    expect(existsSync(join(tmpDir, 'outside.jpg'))).toBe(false)
  })
})

describe('DownloadEngine concurrency', () => {
  test('default concurrency is 3', () => {
    const { engine } = createEngine()
    expect(engine.concurrency).toBe(DEFAULT_CONCURRENCY)
  })

  test('clamps concurrency to [1, 5]', () => {
    expect(createEngine({ concurrency: 0 }).engine.concurrency).toBe(MIN_CONCURRENCY)
    expect(createEngine({ concurrency: -5 }).engine.concurrency).toBe(MIN_CONCURRENCY)
    expect(createEngine({ concurrency: 10 }).engine.concurrency).toBe(MAX_CONCURRENCY)
    expect(createEngine({ concurrency: 100 }).engine.concurrency).toBe(MAX_CONCURRENCY)
  })

  test('concurrent downloads respect maxConcurrency', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'icloud-conc-'))
    try {
      const streams = [new PassThrough(), new PassThrough(), new PassThrough()]
      let callIndex = 0
      const provider = createMockProvider()
      provider.downloadOriginal.mockImplementation(async () => streams[callIndex++])

      const photos = {
        p1: makePhoto({ id: 'p1', remoteId: 'r1', filename: 'f1.jpg' }),
        p2: makePhoto({ id: 'p2', remoteId: 'r2', filename: 'f2.jpg' }),
        p3: makePhoto({ id: 'p3', remoteId: 'r3', filename: 'f3.jpg' }),
      }
      const { engine } = createEngine({
        provider,
        photoSource: createMockPhotoSource(photos),
        concurrency: 3,
      })

      await engine.start(ACCOUNT_ID, ['p1', 'p2', 'p3'], tmpDir)
      await vi.waitFor(() => expect(provider.downloadOriginal).toHaveBeenCalledTimes(3))

      // 3 streams active, no more dispatch
      expect(engine.queue.activeCount).toBe(3)

      // Complete all streams
      streams.forEach((s) => s.end(Buffer.from('content')))
      await flushPromises()
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe('DownloadEngine retry', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-retry-'))
  })
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }))

  test('retries failed download with exponential backoff up to 3 times', async () => {
    const sleepCalls: number[] = []
    const provider = createMockProvider()
    provider.downloadOriginal
      .mockRejectedValueOnce(new Error('fail-1'))
      .mockRejectedValueOnce(new Error('fail-2'))
      .mockRejectedValueOnce(new Error('fail-3'))
      .mockRejectedValueOnce(new Error('fail-4'))

    const { engine, store, complete } = createEngine({
      provider,
      sleep: (ms: number) => {
        sleepCalls.push(ms)
        return Promise.resolve()
      },
    })

    await engine.start(ACCOUNT_ID, ['p1'], tmpDir)
    const result = await complete

    // 1 initial + 3 retries = 4 calls (MAX_RETRY_ATTEMPTS=3)
    expect(provider.downloadOriginal).toHaveBeenCalledTimes(1 + MAX_RETRY_ATTEMPTS)
    // Exponential backoff: BASE * 2^0, BASE * 2^1, BASE * 2^2
    expect(sleepCalls).toEqual([
      RETRY_BACKOFF_BASE_MS * 1,
      RETRY_BACKOFF_BASE_MS * 2,
      RETRY_BACKOFF_BASE_MS * 4,
    ])
    // Item marked as failed
    expect(store.updateItem).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ status: 'failed', errorMessage: expect.any(String) }),
    )
    expect(result.failedFiles).toBe(1)
  })

  test('succeeds after transient failure within retry limit', async () => {
    const provider = createMockProvider()
    provider.downloadOriginal
      .mockRejectedValueOnce(new Error('transient'))
      .mockResolvedValueOnce(Readable.from(Buffer.from('recovered')))

    const { engine, store, complete } = createEngine({
      provider,
      sleep: () => Promise.resolve(),
    })

    await engine.start(ACCOUNT_ID, ['p1'], tmpDir)
    const result = await complete

    expect(provider.downloadOriginal).toHaveBeenCalledTimes(2)
    expect(store.updateItem).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ status: 'completed' }),
    )
    expect(result.completedFiles).toBe(1)
    expect(result.failedFiles).toBe(0)
  })
})

describe('DownloadEngine pause/resume', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-pause-'))
  })
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }))

  test('pausing stops new work but does not cancel a running stream', async () => {
    const activeStream = new PassThrough()
    const provider = createMockProvider()
    provider.downloadOriginal
      .mockResolvedValueOnce(activeStream)
      .mockResolvedValue(Readable.from(Buffer.from('fast')))

    const { engine } = createEngine({ provider, concurrency: 1 })
    const taskId = await engine.start(ACCOUNT_ID, ['p1', 'p2'], tmpDir)

    // Wait for first stream to be active
    await vi.waitFor(() => expect(provider.downloadOriginal).toHaveBeenCalledTimes(1))

    // Pause before first stream ends
    await engine.pause(ACCOUNT_ID, taskId)

    // Queue returns undefined for paused task
    expect(engine.queue.take()).toBeUndefined()
    // Active stream not destroyed
    expect(activeStream.destroyed).toBe(false)

    // End the stream to let worker finish
    activeStream.end(Buffer.from('content-p1'))
    await flushPromises()

    // Provider still only called once (p2 not dispatched because paused)
    expect(provider.downloadOriginal).toHaveBeenCalledTimes(1)
  })

  test('resume re-dispatches pending items', async () => {
    const activeStream = new PassThrough()
    const provider = createMockProvider()
    provider.downloadOriginal
      .mockResolvedValueOnce(activeStream)
      .mockResolvedValue(Readable.from(Buffer.from('p2-content')))

    const photoSource = createMockPhotoSource({
      p1: makePhoto({ id: 'p1', remoteId: 'r1', filename: 'f1.jpg' }),
      p2: makePhoto({ id: 'p2', remoteId: 'r2', filename: 'f2.jpg' }),
    })
    const { engine, complete } = createEngine({ provider, photoSource, concurrency: 1 })
    const taskId = await engine.start(ACCOUNT_ID, ['p1', 'p2'], tmpDir)

    await vi.waitFor(() => expect(provider.downloadOriginal).toHaveBeenCalledTimes(1))
    await engine.pause(ACCOUNT_ID, taskId)
    activeStream.end(Buffer.from('content-p1'))
    await flushPromises()

    // Still 1 call (paused)
    expect(provider.downloadOriginal).toHaveBeenCalledTimes(1)

    // Resume → p2 dispatched
    await engine.resume(ACCOUNT_ID, taskId)
    await complete

    expect(provider.downloadOriginal).toHaveBeenCalledTimes(2)
  })
})

describe('DownloadEngine file conflict', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-conflict-'))
  })
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }))

  test('skips when file exists with identical hash', async () => {
    const content = Buffer.from('same-content')
    const photo = makePhoto({ id: 'p1', filename: 'photo.jpg' })
    const provider = createMockProvider()
    provider.downloadOriginal.mockResolvedValue(Readable.from(content))

    const filePath = expectedPhotoPath(tmpDir, APPLE_ID, 'photo.jpg', photo.takenAt!)
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, content)
    const originalMtime = statMtimeMs(filePath)

    const { engine, store, complete } = createEngine({
      provider,
      photoSource: createMockPhotoSource({ p1: photo }),
    })
    await engine.start(ACCOUNT_ID, ['p1'], tmpDir)
    await complete

    // File not modified
    expect(readFileSync(filePath)).toEqual(content)
    expect(statMtimeMs(filePath)).toBe(originalMtime)
    // Item still marked completed
    expect(store.updateItem).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ status: 'completed' }),
    )
  })

  test('uses sequential suffix when file exists with different hash', async () => {
    const existing = Buffer.from('old-content')
    const downloaded = Buffer.from('new-content')
    const photo = makePhoto({ id: 'p1', filename: 'IMG.HEIC' })
    const provider = createMockProvider()
    provider.downloadOriginal.mockResolvedValue(Readable.from(downloaded))

    const filePath = expectedPhotoPath(tmpDir, APPLE_ID, 'IMG.HEIC', photo.takenAt!)
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, existing)

    const { engine, complete } = createEngine({
      provider,
      photoSource: createMockPhotoSource({ p1: photo }),
    })
    await engine.start(ACCOUNT_ID, ['p1'], tmpDir)
    await complete

    const suffixed = join(dirname(filePath), 'IMG_1.HEIC')
    expect(existsSync(suffixed)).toBe(true)
    expect(readFileSync(suffixed)).toEqual(downloaded)
    // Original file unchanged
    expect(readFileSync(filePath)).toEqual(existing)
  })
})

describe('DownloadEngine recover', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-recover-'))
  })
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }))

  test('recovers running task and marks items with existing file as completed', async () => {
    // p1: file exists with correct size → skip
    // p2: file missing → re-download
    const photo1 = makePhoto({
      id: 'p1',
      filename: 'p1.jpg',
      fileSize: 5,
      takenAt: '2024-01-15T10:00:00.000Z',
    })
    const photo2 = makePhoto({
      id: 'p2',
      filename: 'p2.jpg',
      fileSize: 3,
      takenAt: '2024-02-20T10:00:00.000Z',
    })
    const photoSource = createMockPhotoSource({ p1: photo1, p2: photo2 })

    // Pre-create p1's file with matching size
    const p1Path = expectedPhotoPath(tmpDir, APPLE_ID, 'p1.jpg', photo1.takenAt!)
    mkdirSync(dirname(p1Path), { recursive: true })
    writeFileSync(p1Path, Buffer.from('hello')) // 5 bytes

    const task = makeTask({
      id: 'task-1',
      targetDir: tmpDir,
      status: 'running',
      totalFiles: 2,
    })
    const items = [
      makeItem({ id: 'item-1', taskId: 'task-1', photoIndexId: 'p1', status: 'downloading' }),
      makeItem({ id: 'item-2', taskId: 'task-1', photoIndexId: 'p2', status: 'pending' }),
    ]

    const store = createMockStore({
      listUnfinishedTasks: vi.fn().mockReturnValue([task]),
      listItems: vi.fn().mockReturnValue(items),
    })

    const provider = createMockProvider()
    provider.downloadOriginal.mockResolvedValue(Readable.from(Buffer.from('p2!'))) // 3 bytes

    const { engine, complete } = createEngine({
      store,
      photoSource,
      provider,
    })

    await engine.recover(ACCOUNT_ID)
    await complete

    // p1 marked completed via file-size check
    expect(store.updateItem).toHaveBeenCalledWith(
      ACCOUNT_ID,
      'task-1',
      'item-1',
      expect.objectContaining({ status: 'completed', localPath: p1Path }),
    )
    // p2 re-downloaded and marked completed
    expect(store.updateItem).toHaveBeenCalledWith(
      ACCOUNT_ID,
      'task-1',
      'item-2',
      expect.objectContaining({ status: 'completed' }),
    )
  })

  test('recovers paused task without dispatching new work', async () => {
    const photo1 = makePhoto({ id: 'p1', filename: 'p1.jpg', fileSize: 3 })
    const photoSource = createMockPhotoSource({ p1: photo1 })

    const task = makeTask({
      id: 'task-paused',
      targetDir: tmpDir,
      status: 'paused',
      totalFiles: 1,
    })
    const items = [
      makeItem({ id: 'item-1', taskId: 'task-paused', photoIndexId: 'p1', status: 'pending' }),
    ]

    const store = createMockStore({
      listUnfinishedTasks: vi.fn().mockReturnValue([task]),
      listItems: vi.fn().mockReturnValue(items),
    })
    const provider = createMockProvider()

    const { engine } = createEngine({ store, photoSource, provider })
    await engine.recover(ACCOUNT_ID)

    // No provider calls (task paused, workers not started)
    expect(provider.downloadOriginal).not.toHaveBeenCalled()
    // Queue paused for this task
    expect(engine.queue.take()).toBeUndefined()
    // Task status updated to paused
    expect(store.updateTaskStatus).toHaveBeenCalledWith(ACCOUNT_ID, 'task-paused', 'paused')
  })
})

describe('DownloadEngine progress', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-prog-'))
  })
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }))

  test('persists progress and throttles IPC to at most every 500ms', async () => {
    let currentTime = 0
    const onProgress = vi.fn()
    const photos = {
      p1: makePhoto({ id: 'p1', remoteId: 'r1', filename: 'f1.jpg', fileSize: 10 }),
      p2: makePhoto({ id: 'p2', remoteId: 'r2', filename: 'f2.jpg', fileSize: 10 }),
      p3: makePhoto({ id: 'p3', remoteId: 'r3', filename: 'f3.jpg', fileSize: 10 }),
    }
    const provider = createMockProvider()
    provider.downloadOriginal
      .mockResolvedValueOnce(Readable.from(Buffer.from('c1'))) // 2 bytes
      .mockResolvedValueOnce(Readable.from(Buffer.from('c2')))
      .mockResolvedValueOnce(Readable.from(Buffer.from('c3')))

    const { engine, store, complete } = createEngine({
      photoSource: createMockPhotoSource(photos),
      provider,
      onProgress,
      now: () => currentTime,
      sleep: () => Promise.resolve(),
    })

    await engine.start(ACCOUNT_ID, ['p1', 'p2', 'p3'], tmpDir)
    await complete

    // Progress persisted per file
    expect(store.updateTaskProgress).toHaveBeenCalledTimes(3)
    expect(store.updateTaskProgress).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.any(String),
      expect.objectContaining({ completedFiles: expect.any(Number) }),
    )

    // IPC throttled: 3 files completed at t=0 → at most 2 emits (first + final flush)
    expect(onProgress.mock.calls.length).toBeLessThanOrEqual(2)
  })

  test('emits progress at most once per 500ms window', async () => {
    let currentTime = 0
    const onProgress = vi.fn()
    const photos = {
      p1: makePhoto({ id: 'p1', filename: 'f1.jpg', fileSize: 10 }),
      p2: makePhoto({ id: 'p2', remoteId: 'r2', filename: 'f2.jpg', fileSize: 10 }),
    }
    const provider = createMockProvider()
    provider.downloadOriginal
      .mockImplementationOnce(async () => {
        currentTime = 0
        return Readable.from(Buffer.from('c1'))
      })
      .mockImplementationOnce(async () => {
        currentTime = PROGRESS_THROTTLE_MS + 1
        return Readable.from(Buffer.from('c2'))
      })

    const { engine, complete } = createEngine({
      photoSource: createMockPhotoSource(photos),
      provider,
      onProgress,
      now: () => currentTime,
      sleep: () => Promise.resolve(),
    })

    await engine.start(ACCOUNT_ID, ['p1', 'p2'], tmpDir)
    await complete

    // 2 files at different 500ms windows → 2 emits + 1 final flush = at most 3
    // But could be 2 if final flush coincides with 2nd emit
    expect(onProgress.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(onProgress.mock.calls.length).toBeLessThanOrEqual(3)
  })
})

function statMtimeMs(path: string): number {
  return statSync(path).mtimeMs
}
