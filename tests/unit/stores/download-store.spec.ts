import { describe, test, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useDownloadStore } from '@/stores/download-store'
import type {
  DownloadError,
  DownloadProgress,
  DownloadResult,
  ElectronAPI,
} from '@shared/ipc-types'

/**
 * 构造一个仅填充测试所需方法的 ElectronAPI mock。
 * 其余方法以 vi.fn 占位，避免任何真实 IPC 调用。
 */
function mockElectronAPI(): ElectronAPI {
  return {
    auth: { login: vi.fn(), verify2FA: vi.fn(), logout: vi.fn() },
    account: { list: vi.fn(), switch: vi.fn(), remove: vi.fn() },
    photo: { list: vi.fn(), albums: vi.fn(), thumbnail: vi.fn(), detail: vi.fn() },
    download: {
      start: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      cancel: vi.fn(),
      retryFailed: vi.fn(),
    },
    sync: { start: vi.fn(), confirm: vi.fn() },
    delete: { execute: vi.fn() },
    system: { selectDirectory: vi.fn(), getDiskSpace: vi.fn(), getStorageInfo: vi.fn() },
    settings: { get: vi.fn(), update: vi.fn() },
    history: { list: vi.fn(), detail: vi.fn() },
  } as unknown as ElectronAPI
}

function makeProgress(overrides: Partial<DownloadProgress> = {}): DownloadProgress {
  return {
    taskId: 'task-A',
    totalFiles: 10,
    completedFiles: 0,
    failedFiles: 0,
    totalBytes: 1024 * 1024 * 10,
    downloadedBytes: 0,
    speed: 0,
    eta: 0,
    currentFile: '',
    ...overrides,
  }
}

function makeResult(overrides: Partial<DownloadResult> = {}): DownloadResult {
  return {
    taskId: 'task-A',
    totalFiles: 10,
    completedFiles: 10,
    failedFiles: 0,
    totalBytes: 1024 * 1024 * 10,
    duration: 1000,
    ...overrides,
  }
}

function makeError(overrides: Partial<DownloadError> = {}): DownloadError {
  return {
    taskId: 'task-A',
    fileId: 'file-1',
    filename: 'IMG_0001.HEIC',
    error: 'Connection timeout',
    retryCount: 3,
    ...overrides,
  }
}

describe('downloadStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = mockElectronAPI()
  })

  describe('prepareDownload (confirmation gate)', () => {
    test('stashes pending selection without starting download', () => {
      const store = useDownloadStore()
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>

      store.prepareDownload(['f1', 'f2'], 1024, '/target')

      expect(store.pendingSelection).toEqual({
        fileIds: ['f1', 'f2'],
        estimatedSize: 1024,
        targetDir: '/target',
      })
      expect(startSpy).not.toHaveBeenCalled()
    })

    test('cancelConfirm clears pending selection without starting download', () => {
      const store = useDownloadStore()
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>
      store.prepareDownload(['f1'], 1024, '/target')

      store.cancelConfirm()

      expect(store.pendingSelection).toBeNull()
      expect(startSpy).not.toHaveBeenCalled()
    })
  })

  describe('confirmStart', () => {
    test('starts download via IPC with stashed selection and clears pending', async () => {
      const store = useDownloadStore()
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>
      startSpy.mockResolvedValue('task-1')
      store.prepareDownload(['f1', 'f2'], 1024, '/target')

      await store.confirmStart()

      expect(startSpy).toHaveBeenCalledWith(['f1', 'f2'], '/target')
      expect(store.pendingSelection).toBeNull()
      expect(store.tasks['task-1']).toBeDefined()
      expect(store.tasks['task-1'].status).toBe('running')
      expect(store.tasks['task-1'].targetDir).toBe('/target')
    })

    test('does nothing when there is no pending selection', async () => {
      const store = useDownloadStore()
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>

      await store.confirmStart()

      expect(startSpy).not.toHaveBeenCalled()
    })
  })

  describe('onProgress', () => {
    test('updates only the matching task; other tasks remain undefined', async () => {
      const store = useDownloadStore()
      store.prepareDownload(['f1'], 0, '/target')
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>
      startSpy.mockResolvedValue('task-A')
      await store.confirmStart()

      store.onProgress(makeProgress({ taskId: 'task-A', speed: 1024, eta: 60 }))

      expect(store.tasks['task-A'].speed).toBe(1024)
      expect(store.tasks['task-A'].eta).toBe(60)
      expect(store.tasks['task-B']).toBeUndefined()
    })

    test('updates completedFiles and downloadedBytes together', async () => {
      const store = useDownloadStore()
      store.prepareDownload(['f1'], 0, '/target')
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>
      startSpy.mockResolvedValue('task-A')
      await store.confirmStart()

      store.onProgress(
        makeProgress({ taskId: 'task-A', completedFiles: 5, downloadedBytes: 1024 * 5 }),
      )

      expect(store.tasks['task-A'].completedFiles).toBe(5)
      expect(store.tasks['task-A'].downloadedBytes).toBe(1024 * 5)
    })

    test('auto-creates unknown task as paused and marks recovered', () => {
      const store = useDownloadStore()

      store.onProgress(makeProgress({ taskId: 'recovered-1', completedFiles: 3 }))

      expect(store.tasks['recovered-1']).toBeDefined()
      expect(store.tasks['recovered-1'].status).toBe('paused')
      expect(store.recoveredTaskIds.has('recovered-1')).toBe(true)
      expect(store.tasks['recovered-1'].completedFiles).toBe(3)
    })
  })

  describe('onComplete', () => {
    test('marks the matching task as completed with final stats', async () => {
      const store = useDownloadStore()
      store.prepareDownload(['f1'], 0, '/target')
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>
      startSpy.mockResolvedValue('task-A')
      await store.confirmStart()

      store.onComplete(
        makeResult({
          taskId: 'task-A',
          completedFiles: 10,
          failedFiles: 1,
          duration: 5000,
        }),
      )

      expect(store.tasks['task-A'].status).toBe('completed')
      expect(store.tasks['task-A'].completedFiles).toBe(10)
      expect(store.tasks['task-A'].failedFiles).toBe(1)
    })
  })

  describe('onError', () => {
    test('records failed file with error and retry count for its task only', async () => {
      const store = useDownloadStore()
      store.prepareDownload(['f1'], 0, '/target')
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>
      startSpy.mockResolvedValue('task-A')
      await store.confirmStart()

      store.onError(makeError({ taskId: 'task-A', filename: 'IMG_0001.HEIC', retryCount: 3 }))

      expect(store.failedFiles['task-A']).toHaveLength(1)
      expect(store.failedFiles['task-A'][0].filename).toBe('IMG_0001.HEIC')
      expect(store.failedFiles['task-A'][0].retryCount).toBe(3)
      expect(store.failedFiles['task-B']).toBeUndefined()
    })

    test('appends subsequent errors to the same task list', async () => {
      const store = useDownloadStore()
      store.prepareDownload(['f1'], 0, '/target')
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>
      startSpy.mockResolvedValue('task-A')
      await store.confirmStart()

      store.onError(makeError({ taskId: 'task-A', fileId: 'f1', filename: 'A.HEIC' }))
      store.onError(makeError({ taskId: 'task-A', fileId: 'f2', filename: 'B.HEIC' }))

      expect(store.failedFiles['task-A']).toHaveLength(2)
    })
  })

  describe('pause / resume / cancel / retryFailed', () => {
    test('pause calls IPC pause with taskId', async () => {
      const store = useDownloadStore()
      const pauseSpy = window.electronAPI.download.pause as ReturnType<typeof vi.fn>
      pauseSpy.mockResolvedValue(undefined)
      store.prepareDownload(['f1'], 0, '/target')
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>
      startSpy.mockResolvedValue('task-A')
      await store.confirmStart()

      await store.pause('task-A')

      expect(pauseSpy).toHaveBeenCalledWith('task-A')
      expect(store.tasks['task-A'].status).toBe('paused')
    })

    test('resume calls IPC resume and clears recovered flag', async () => {
      const store = useDownloadStore()
      const resumeSpy = window.electronAPI.download.resume as ReturnType<typeof vi.fn>
      resumeSpy.mockResolvedValue(undefined)
      store.markRecovered('task-A')
      store.onProgress(makeProgress({ taskId: 'task-A' }))

      await store.resume('task-A')

      expect(resumeSpy).toHaveBeenCalledWith('task-A')
      expect(store.tasks['task-A'].status).toBe('running')
      expect(store.recoveredTaskIds.has('task-A')).toBe(false)
    })

    test('cancel calls IPC cancel and removes task and failed files from store', async () => {
      const store = useDownloadStore()
      const cancelSpy = window.electronAPI.download.cancel as ReturnType<typeof vi.fn>
      cancelSpy.mockResolvedValue(undefined)
      store.prepareDownload(['f1'], 0, '/target')
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>
      startSpy.mockResolvedValue('task-A')
      await store.confirmStart()
      store.onError(makeError({ taskId: 'task-A' }))

      await store.cancel('task-A')

      expect(cancelSpy).toHaveBeenCalledWith('task-A')
      expect(store.tasks['task-A']).toBeUndefined()
      expect(store.failedFiles['task-A']).toBeUndefined()
    })

    test('retryFailed calls IPC retryFailed with taskId', async () => {
      const store = useDownloadStore()
      const retrySpy = window.electronAPI.download.retryFailed as ReturnType<typeof vi.fn>
      retrySpy.mockResolvedValue(undefined)
      store.prepareDownload(['f1'], 0, '/target')
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>
      startSpy.mockResolvedValue('task-A')
      await store.confirmStart()
      store.onError(makeError({ taskId: 'task-A' }))

      await store.retryFailed('task-A')

      expect(retrySpy).toHaveBeenCalledWith('task-A')
      expect(store.failedFiles['task-A']).toEqual([])
    })
  })
})
