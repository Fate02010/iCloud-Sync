import { describe, test, expect, vi } from 'vitest'
import { SyncManager } from '@electron/modules/sync/sync-manager'
import type { SyncManagerDeps } from '@electron/modules/sync/sync-types'
import type { PhotoMetadata } from '@shared/ipc-types'
import type { PhotoIndexInput } from '@electron/database/repositories/photo-index-repo'
import type { SettingsRow } from '@electron/database/repositories/settings-repo'

const ACCOUNT_ID = 'acc-1'
const FIXED_NOW = new Date('2026-01-01T00:00:00.000Z')

function makePhoto(overrides: Partial<PhotoMetadata> = {}): PhotoMetadata {
  return {
    id: 'p1',
    remoteId: 'r1',
    filename: 'photo.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 1024,
    width: 100,
    height: 100,
    takenAt: '2024-01-01T00:00:00.000Z',
    downloaded: false,
    ...overrides,
  }
}

function makeSettingsRow(overrides: Partial<SettingsRow> = {}): SettingsRow {
  return {
    id: ACCOUNT_ID,
    accountId: ACCOUNT_ID,
    downloadDir: '/tmp/icloud-sync',
    directoryStructure: 'year-month',
    concurrency: 3,
    syncFrequency: 'manual',
    lastSyncAt: null,
    theme: 'system',
    language: 'zh-CN',
    createdAt: '',
    updatedAt: '',
    ...overrides,
  }
}

interface Mocks {
  manager: SyncManager
  photoSource: {
    listDownloadedRemoteIds: ReturnType<typeof vi.fn>
    upsert: ReturnType<typeof vi.fn>
  }
  settingsRepo: {
    get: ReturnType<typeof vi.fn>
    upsert: ReturnType<typeof vi.fn>
  }
  downloadEngine: {
    createTask: ReturnType<typeof vi.fn>
    hasActiveTask: ReturnType<typeof vi.fn>
  }
  provider: {
    getPhotoList: ReturnType<typeof vi.fn>
  }
  sendEvent: ReturnType<typeof vi.fn>
}

function createMocks(options: {
  photos?: PhotoMetadata[]
  downloadedRemoteIds?: Set<string>
  settings?: SettingsRow
  hasActiveTask?: boolean
  catalogCoordinator?: SyncManagerDeps['catalogCoordinator']
} = {}): Mocks {
  const photoSource = {
    listDownloadedRemoteIds: vi.fn(
      () => options.downloadedRemoteIds ?? new Set<string>(),
    ),
    upsert: vi.fn(),
  }
  const settingsRepo = {
    get: vi.fn(() => options.settings ?? makeSettingsRow()),
    upsert: vi.fn(),
  }
  const downloadEngine = {
    createTask: vi.fn(async () => 'task-1'),
    hasActiveTask: vi.fn(() => options.hasActiveTask ?? false),
  }
  const provider = {
    getPhotoList: vi.fn(async () => options.photos ?? []),
  }
  const sendEvent = vi.fn()

  const deps: SyncManagerDeps = {
    photoSource,
    settingsRepo,
    downloadEngine,
    provider,
    sendEvent,
    now: () => FIXED_NOW,
    catalogCoordinator: options.catalogCoordinator,
  }
  const manager = new SyncManager(deps)

  return { manager, photoSource, settingsRepo, downloadEngine, provider, sendEvent }
}

describe('SyncManager.start', () => {
  test('fetches remote list and diffs against downloaded remote IDs', async () => {
    const photos = [
      makePhoto({ id: 'p1', remoteId: 'r1' }),
      makePhoto({ id: 'p2', remoteId: 'r2' }),
    ]
    const mocks = createMocks({
      photos,
      downloadedRemoteIds: new Set(['r1']),
    })

    const result = await mocks.manager.start(ACCOUNT_ID)

    expect(mocks.provider.getPhotoList).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({ accountId: ACCOUNT_ID }),
    )
    expect(mocks.photoSource.listDownloadedRemoteIds).toHaveBeenCalledWith(ACCOUNT_ID)
    expect(result.totalCount).toBe(1)
    expect(result.samplePhotos[0].remoteId).toBe('r2')
  })

  test('preview returns at most 20 sample photos and sums total bytes', async () => {
    const photos = Array.from({ length: 25 }, (_, i) =>
      makePhoto({
        id: `p${i}`,
        remoteId: `r${i}`,
        fileSize: 100,
        fileType: i % 2 === 0 ? 'photo' : 'video',
      }),
    )
    const mocks = createMocks({ photos })

    const result = await mocks.manager.start(ACCOUNT_ID)

    expect(result.samplePhotos).toHaveLength(20)
    expect(result.totalCount).toBe(25)
    expect(result.preview.totalSize).toBe(25 * 100)
    expect(result.preview.newPhotos).toBe(13)
    expect(result.preview.newVideos).toBe(12)
  })

  test('zero new items sends sync:complete without preview or download task', async () => {
    const photos = [makePhoto({ id: 'p1', remoteId: 'r1' })]
    const mocks = createMocks({
      photos,
      downloadedRemoteIds: new Set(['r1']),
    })

    await mocks.manager.start(ACCOUNT_ID)

    expect(mocks.sendEvent).not.toHaveBeenCalledWith(
      'sync:preview',
      expect.anything(),
    )
    expect(mocks.sendEvent).toHaveBeenCalledWith(
      'sync:complete',
      expect.objectContaining({ newFiles: 0, totalSize: 0, errors: 0 }),
    )
  })

  test('uses the shared full scan and does not call the provider list endpoint', async () => {
    const photos = [
      makePhoto({ id: 'p1', remoteId: 'r1' }),
      makePhoto({ id: 'p2', remoteId: 'r2' }),
    ]
    const catalogCoordinator = {
      startFullScan: vi.fn(async (_accountId: string, consumer?: (items: PhotoMetadata[]) => void | Promise<void>) => {
        await consumer?.(photos)
        return { status: 'complete' }
      }),
    }
    const mocks = createMocks({ catalogCoordinator })

    const result = await mocks.manager.start(ACCOUNT_ID)

    expect(catalogCoordinator.startFullScan).toHaveBeenCalledWith(ACCOUNT_ID, expect.any(Function))
    expect(mocks.provider.getPhotoList).not.toHaveBeenCalled()
    expect(result.totalCount).toBe(2)
  })
})

describe('SyncManager.confirm', () => {
  test('upserts photo index and invokes download engine with file ids and target dir', async () => {
    const photos = [
      makePhoto({ id: 'p1', remoteId: 'r1', fileSize: 100 }),
      makePhoto({ id: 'p2', remoteId: 'r2', fileSize: 200 }),
    ]
    const mocks = createMocks({ photos })

    await mocks.manager.start(ACCOUNT_ID)
    const taskId = await mocks.manager.confirm(ACCOUNT_ID)

    expect(mocks.photoSource.upsert).toHaveBeenCalledTimes(2)
    expect(mocks.photoSource.upsert).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({ id: 'p1', remoteId: 'r1' } satisfies Partial<PhotoIndexInput>),
    )
    expect(mocks.downloadEngine.createTask).toHaveBeenCalledWith(
      ACCOUNT_ID,
      ['p1', 'p2'],
      '/tmp/icloud-sync',
      'year-month',
    )
    expect(taskId).toBe('task-1')
  })

  test('creates one legacy download item per remote identity', async () => {
    const photos = [
      makePhoto({ id: 'p1', remoteId: 'r1' }),
      makePhoto({ id: 'p1-duplicate', remoteId: 'r1' }),
      makePhoto({ id: 'p2', remoteId: 'r2' }),
    ]
    const mocks = createMocks({ photos })

    await mocks.manager.start(ACCOUNT_ID)
    await mocks.manager.confirm(ACCOUNT_ID)

    expect(mocks.photoSource.upsert).toHaveBeenCalledTimes(2)
    expect(mocks.downloadEngine.createTask).toHaveBeenCalledWith(
      ACCOUNT_ID,
      ['p1', 'p2'],
      '/tmp/icloud-sync',
      'year-month',
    )
  })
})

describe('SyncManager.runScheduled', () => {
  test('daily sync defers when a download task is active and computes next sync time', async () => {
    const mocks = createMocks({
      photos: [makePhoto({ id: 'p1', remoteId: 'r1' })],
      settings: makeSettingsRow({ syncFrequency: 'daily' }),
      hasActiveTask: true,
    })

    await mocks.manager.runScheduled(ACCOUNT_ID)

    expect(mocks.downloadEngine.createTask).not.toHaveBeenCalled()
    expect(mocks.manager.nextSyncAt(ACCOUNT_ID)).toBeDefined()
  })

  test('deferred scheduled sync is registered and runs after active download finishes', async () => {
    const mocks = createMocks({
      photos: [makePhoto({ id: 'p1', remoteId: 'r1', fileSize: 100 })],
      settings: makeSettingsRow({ syncFrequency: 'daily' }),
      hasActiveTask: true,
    })

    await mocks.manager.runScheduled(ACCOUNT_ID)
    expect(mocks.downloadEngine.createTask).not.toHaveBeenCalled()

    // Download finishes; next scheduled trigger should run the deferred sync end-to-end.
    mocks.downloadEngine.hasActiveTask.mockReturnValue(false)
    await mocks.manager.runScheduled(ACCOUNT_ID)

    expect(mocks.downloadEngine.createTask).toHaveBeenCalledWith(
      ACCOUNT_ID,
      ['p1'],
      '/tmp/icloud-sync',
      'year-month',
    )
  })

  test('manual frequency has no scheduled next sync', async () => {
    const mocks = createMocks({
      settings: makeSettingsRow({ syncFrequency: 'manual' }),
    })

    expect(mocks.manager.nextSyncAt(ACCOUNT_ID)).toBeUndefined()
  })
})
