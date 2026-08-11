import { defineStore } from 'pinia'
import { ref } from 'vue'
import type {
  BackupSummary,
  SyncFailure,
  SyncMode,
  SyncPreparation,
  SyncProfile,
  SyncProgress,
  SyncResult,
  SyncRunSnapshot,
} from '@shared/ipc-types'

export type SyncUiState =
  | 'loading-profile'
  | 'needs-target'
  | 'idle'
  | 'scanning'
  | 'previewing'
  | 'awaiting-confirmation'
  | 'syncing'
  | 'paused'
  | 'completed'
  | 'partial-failed'
  | 'error'

/** Renderer-side mirror of the persisted full-library sync state machine. */
export const useSyncStore = defineStore('sync', () => {
  const uiState = ref<SyncUiState>('idle')
  const profile = ref<SyncProfile | null>(null)
  const backupSummary = ref<BackupSummary | null>(null)
  const preparation = ref<SyncPreparation | null>(null)
  const run = ref<SyncRunSnapshot | null>(null)
  const preview = ref<{ newPhotos: number; newVideos: number; totalSize: number } | null>(null)
  const progress = ref<SyncProgress | null>(null)
  const result = ref<SyncResult | null>(null)
  const errorCode = ref<string | undefined>(undefined)
  const errorMessage = ref<string | undefined>(undefined)
  let unsubscribe: (() => void) | null = null
  let activeAccountId: string | null = null
  let accountGeneration = 0
  let profileRequest = 0
  let summaryRequest = 0

  function subscribe(): void {
    if (unsubscribe) return
    const offPreview = window.electronEvents.on('sync:preview', (payload) => {
      if (!isActiveAccount(payload.accountId)) return
      preview.value = payload
      uiState.value = 'previewing'
    })
    const offProgress = window.electronEvents.on('sync:progress', (payload) => {
      if (!isActiveAccount(payload.accountId)) return
      applyProgress(payload)
    })
    const offComplete = window.electronEvents.on('sync:complete', (payload) => {
      if (!isActiveAccount(payload.accountId)) return
      result.value = payload
      if (run.value && payload.runId === run.value.id && payload.status) {
        run.value = { ...run.value, status: payload.status }
      }
      uiState.value = payload.status === 'partial_failed' ? 'partial-failed' : 'completed'
      void refreshSummary()
    })
    const offFailed = window.electronEvents.on('sync:failed', (payload) => {
      if (!isActiveAccount(payload.accountId)) return
      applyFailure(payload)
      void refreshSummary()
    })
    const offCatalogProgress = window.electronEvents.on('photo:catalog-progress', (payload) => {
      if (!isActiveAccount(payload.accountId)) return
      if (payload.catalog.status === 'complete') void refreshSummary()
    })
    unsubscribe = () => {
      offPreview()
      offProgress()
      offComplete()
      offFailed()
      offCatalogProgress()
      unsubscribe = null
    }
  }

  async function loadProfile(): Promise<void> {
    const request = ++profileRequest
    const summaryRequestId = ++summaryRequest
    profile.value = null
    backupSummary.value = null
    uiState.value = 'loading-profile'
    try {
      const [nextProfile, nextSummary] = await Promise.all([
        window.electronAPI.sync.profile(),
        window.electronAPI.sync.summary(),
      ])
      if (request !== profileRequest) return
      profile.value = nextProfile
      if (summaryRequestId === summaryRequest) backupSummary.value = nextSummary
      uiState.value = profile.value ? 'idle' : 'needs-target'
      errorCode.value = undefined
      errorMessage.value = undefined
    } catch (error) {
      if (request !== profileRequest) return
      setError(error)
    }
  }

  async function refreshSummary(): Promise<void> {
    const request = ++summaryRequest
    try {
      const nextSummary = await window.electronAPI.sync.summary()
      if (request === summaryRequest) backupSummary.value = nextSummary
    } catch {
      // Summary refresh must not replace an actionable sync state with an error screen.
    }
  }

  function resetAccountContext(accountId: string | null = null): void {
    activeAccountId = accountId
    accountGeneration++
    profileRequest++
    summaryRequest++
    profile.value = null
    backupSummary.value = null
    clearTransientState()
    uiState.value = 'loading-profile'
  }

  async function configureTarget(targetDir: string): Promise<void> {
    const generation = accountGeneration
    try {
      const nextProfile = await window.electronAPI.sync.configureTarget(targetDir)
      if (!isCurrentGeneration(generation)) return
      profile.value = nextProfile
      uiState.value = 'idle'
      errorCode.value = undefined
      errorMessage.value = undefined
    } catch (error) {
      if (!isCurrentGeneration(generation)) return
      setError(error)
    }
  }

  async function setFrequency(frequency: SyncProfile['syncFrequency']): Promise<void> {
    const generation = accountGeneration
    try {
      const nextProfile = await window.electronAPI.sync.setFrequency(frequency)
      if (!isCurrentGeneration(generation)) return
      profile.value = nextProfile
      errorCode.value = undefined
      errorMessage.value = undefined
    } catch (error) {
      if (!isCurrentGeneration(generation)) return
      setError(error)
    }
  }

  async function prepare(mode?: SyncMode): Promise<void> {
    const generation = accountGeneration
    clearTransientState()
    subscribe()
    uiState.value = 'scanning'
    try {
      const nextPreparation = await window.electronAPI.sync.prepare(mode)
      if (!isCurrentGeneration(generation)) return
      preparation.value = nextPreparation
      uiState.value = 'awaiting-confirmation'
      void refreshSummary()
    } catch (error) {
      if (!isCurrentGeneration(generation)) return
      setError(error)
    }
  }

  async function confirm(runId = preparation.value?.runId): Promise<SyncRunSnapshot | undefined> {
    if (!runId) return undefined
    const generation = accountGeneration
    uiState.value = 'syncing'
    try {
      const snapshot = await window.electronAPI.sync.confirm(runId)
      if (!isCurrentGeneration(generation)) return undefined
      run.value = snapshot
      preparation.value = null
      applyRunState(snapshot)
      return snapshot
    } catch (error) {
      if (!isCurrentGeneration(generation)) return undefined
      setError(error)
      return undefined
    }
  }

  /** Legacy selected-download API retained for the existing downloads page. */
  async function startSync(): Promise<void> {
    const generation = accountGeneration
    clearTransientState()
    subscribe()
    uiState.value = 'scanning'
    try {
      await window.electronAPI.sync.start()
    } catch (error) {
      if (!isCurrentGeneration(generation)) return
      setError(error)
    }
  }

  async function confirmSync(): Promise<string> {
    uiState.value = 'syncing'
    return await window.electronAPI.sync.confirm()
  }

  async function pause(runId = run.value?.id): Promise<void> {
    if (!runId) return
    const generation = accountGeneration
    try {
      const snapshot = await window.electronAPI.sync.pause(runId)
      if (!isCurrentGeneration(generation)) return
      run.value = snapshot
      applyRunState(snapshot)
    } catch (error) {
      if (!isCurrentGeneration(generation)) return
      setError(error)
    }
  }

  async function resume(runId = run.value?.id): Promise<void> {
    if (!runId) return
    const generation = accountGeneration
    try {
      const snapshot = await window.electronAPI.sync.resume(runId)
      if (!isCurrentGeneration(generation)) return
      run.value = snapshot
      applyRunState(snapshot)
    } catch (error) {
      if (!isCurrentGeneration(generation)) return
      setError(error)
    }
  }

  async function cancel(runId = run.value?.id): Promise<void> {
    if (!runId) return
    const generation = accountGeneration
    try {
      const snapshot = await window.electronAPI.sync.cancel(runId)
      if (!isCurrentGeneration(generation)) return
      run.value = snapshot
      applyRunState(snapshot)
    } catch (error) {
      if (!isCurrentGeneration(generation)) return
      setError(error)
    }
  }

  async function retryFailed(runId = run.value?.id): Promise<void> {
    if (!runId) return
    const generation = accountGeneration
    try {
      const snapshot = await window.electronAPI.sync.retryFailed(runId)
      if (!isCurrentGeneration(generation)) return
      run.value = snapshot
      applyRunState(snapshot)
    } catch (error) {
      if (!isCurrentGeneration(generation)) return
      setError(error)
    }
  }

  async function refreshStatus(runId = run.value?.id): Promise<void> {
    if (!runId) return
    const generation = accountGeneration
    try {
      const snapshot = await window.electronAPI.sync.status(runId)
      if (!isCurrentGeneration(generation)) return
      if (snapshot) {
        run.value = snapshot
        applyRunState(snapshot)
      }
    } catch (error) {
      if (!isCurrentGeneration(generation)) return
      setError(error)
    }
  }

  function applyProgress(payload: SyncProgress): void {
    progress.value = payload
    // Scanner progress can arrive just after prepare() resolves through IPC.
    // It must not move an already rendered confirmation card back to scanning.
    if (payload.phase === 'scanning' && uiState.value === 'awaiting-confirmation') return
    if (payload.snapshot) {
      run.value = payload.snapshot
      applyRunState(payload.snapshot)
      return
    }
    if (isRunSnapshot(payload)) {
      run.value = payload
      applyRunState(payload)
      return
    }
    uiState.value = payload.phase === 'scanning' ? 'scanning' : 'syncing'
  }

  function applyFailure(failure: SyncFailure): void {
    errorCode.value = failure.code
    errorMessage.value = failure.message
    if (run.value?.id === failure.runId) {
      run.value = { ...run.value, status: 'partial_failed' }
      uiState.value = 'partial-failed'
    } else {
      uiState.value = 'error'
    }
  }

  function applyRunState(snapshot: SyncRunSnapshot): void {
    switch (snapshot.status) {
      case 'scanning': uiState.value = 'scanning'; break
      case 'paused': uiState.value = 'paused'; break
      case 'completed': uiState.value = 'completed'; break
      case 'partial_failed': uiState.value = 'partial-failed'; break
      case 'cancelled': uiState.value = 'idle'; break
      case 'awaiting_confirmation': uiState.value = 'awaiting-confirmation'; break
      default: uiState.value = 'syncing'
    }
  }

  function clearTransientState(): void {
    preparation.value = null
    run.value = null
    preview.value = null
    progress.value = null
    result.value = null
    errorCode.value = undefined
    errorMessage.value = undefined
  }

  function isActiveAccount(accountId: string): boolean {
    return accountId === activeAccountId
  }

  function isCurrentGeneration(generation: number): boolean {
    return generation === accountGeneration
  }

  function setError(error: unknown): void {
    const value = error as { code?: unknown; message?: unknown }
    errorCode.value = typeof value.code === 'string' ? value.code : 'sync:unknown'
    errorMessage.value = typeof value.message === 'string' ? value.message : String(error)
    uiState.value = 'error'
  }

  function reset(): void {
    clearTransientState()
    uiState.value = profile.value ? 'idle' : 'needs-target'
  }

  return {
    uiState,
    status: uiState,
    profile,
    backupSummary,
    preparation,
    run,
    preview,
    progress,
    result,
    errorCode,
    errorMessage,
    subscribe,
    loadProfile,
    refreshSummary,
    resetAccountContext,
    configureTarget,
    setFrequency,
    prepare,
    confirm,
    startSync,
    confirmSync,
    pause,
    resume,
    cancel,
    retryFailed,
    refreshStatus,
    reset,
  }
})

function isRunSnapshot(payload: unknown): payload is SyncRunSnapshot {
  const candidate = payload as { id?: unknown; status?: unknown; mode?: unknown; accountId?: unknown }
  return typeof candidate.id === 'string'
    && typeof candidate.accountId === 'string'
    && typeof candidate.mode === 'string'
    && typeof candidate.status === 'string'
}
