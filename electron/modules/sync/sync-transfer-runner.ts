import { join } from 'node:path'
import { IPC_CHANNELS } from '@shared/constants'
import { assertEnoughSpace, assertMatchingVolume } from '@electron/modules/system/download-target-policy'
import { stagingDirectoryFor } from './sync-file-layout'
import {
  SyncDomainError,
  type SyncPauseReason,
  type SyncRunSnapshot,
  type SyncTransferRunnerDeps,
} from './sync-types'
import type { SyncItemRow } from '@electron/database/repositories/sync-item-repo'
import type { SyncRunRow } from '@electron/database/repositories/sync-run-repo'

const PAGE_SIZE = 100
const INITIAL_CONCURRENCY = 2
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000]
const TEMPORARY_ERROR_CODES = new Set([
  'engine_network_unavailable',
  'engine_service_unavailable',
  'engine_request_failed',
  'engine_unavailable',
  'engine_throttled',
])

interface RunState {
  run: SyncRunRow
  status: SyncRunSnapshot['status']
  pauseReason?: SyncPauseReason
  completedFiles: number
  failedFiles: number
  downloadedBytes: number
  completedBytes: number
  inFlightBytes: Map<string, number>
  currentFilename?: string
  startedAt: number
  activeLimit: number
  stop: boolean
  cancelled: boolean
}

export class SyncTransferRunner {
  private readonly now: () => Date
  private readonly sleep: (milliseconds: number) => Promise<void>
  private readonly states = new Map<string, RunState>()

  constructor(private readonly deps: SyncTransferRunnerDeps) {
    this.now = deps.now ?? (() => new Date())
    this.sleep = deps.sleep ?? defaultSleep
  }

  async run(runId: string, accountId?: string): Promise<SyncRunSnapshot | undefined> {
    const run = this.findRun(runId, accountId)
    if (!run) return undefined
    if (run.userPaused && run.status === 'paused') return this.snapshotFromRun(run)
    if (run.status === 'completed' || run.status === 'cancelled') return this.snapshotFromRun(run)

    const state: RunState = {
      run,
      status: 'syncing',
      completedFiles: run.completedFiles,
      failedFiles: run.failedFiles,
      downloadedBytes: run.downloadedBytes,
      completedBytes: run.downloadedBytes,
      inFlightBytes: new Map(),
      startedAt: this.now().getTime(),
      activeLimit: INITIAL_CONCURRENCY,
      stop: false,
      cancelled: false,
    }
    this.states.set(runId, state)
    this.deps.runRepo.updateStatus(run.accountId, runId, 'syncing', {
      pauseReason: null,
      userPaused: false,
      errorCode: null,
      errorSummary: null,
    })

    try {
      await this.transferPages(state)
    } catch (error) {
      this.pauseForError(state, error)
    }

    const result = await this.finish(state)
    this.states.delete(runId)
    return result
  }

  async pause(accountId: string, runId: string): Promise<void> {
    const run = this.deps.runRepo.get(accountId, runId)
    if (!run) throw new SyncDomainError('sync:run_not_found', 'sync run was not found')
    const state = this.states.get(runId)
    if (state) {
      state.stop = true
      state.pauseReason = 'user'
      state.status = 'paused'
    }
    this.deps.runRepo.updateStatus(accountId, runId, 'paused', { pauseReason: 'user', userPaused: true })
  }

  async resume(accountId: string, runId: string): Promise<SyncRunSnapshot | undefined> {
    const run = this.deps.runRepo.get(accountId, runId)
    if (!run) throw new SyncDomainError('sync:run_not_found', 'sync run was not found')
    if (run.status === 'cancelled' || run.status === 'completed') return this.snapshotFromRun(run)
    this.deps.runRepo.updateStatus(accountId, runId, 'syncing', { pauseReason: null, userPaused: false })
    return this.run(runId, accountId)
  }

  async cancel(accountId: string, runId: string): Promise<void> {
    const run = this.deps.runRepo.get(accountId, runId)
    if (!run) throw new SyncDomainError('sync:run_not_found', 'sync run was not found')
    const state = this.states.get(runId)
    if (state) {
      state.stop = true
      state.cancelled = true
      state.status = 'cancelled'
    }
    this.deps.runRepo.updateStatus(accountId, runId, 'cancelled', { pauseReason: null, userPaused: true })
  }

  async retryFailed(accountId: string, runId: string): Promise<SyncRunSnapshot | undefined> {
    const claim = this.deps.runRepo.claimFailedRetry(accountId, runId)
    if (claim.status === 'not-found') throw new SyncDomainError('sync:run_not_found', 'sync run was not found')
    if (claim.status === 'active') throw new SyncDomainError('sync:run_active', 'a sync run is already active for this account')
    if (claim.status === 'invalid') throw new SyncDomainError('sync:run_not_retryable', 'sync run cannot be retried')
    return this.run(runId, accountId)
  }

  async recover(accountId: string): Promise<string[]> {
    const recoverable = this.deps.runRepo.listRecoverable(accountId)
    const resumed: string[] = []
    for (const run of recoverable) {
      if (run.userPaused || run.pauseReason === 'session_expired' || run.pauseReason === 'target_unavailable' || run.pauseReason === 'insufficient_space') continue
      const session = await this.deps.provider.getSessionStatus()
      if (!session.valid) continue
      try {
        this.deps.systemService.assertWritable(run.targetDir)
        const volume = await this.deps.systemService.getVolumeIdentity(run.targetDir)
        assertMatchingVolume(run.targetVolumeIdentity, volume)
        const disk = await this.deps.systemService.getDiskSpace(run.targetDir)
        assertEnoughSpace(disk.free, Math.max(0, run.estimatedBytes - run.downloadedBytes), disk.total)
      } catch {
        continue
      }
      await this.run(run.id, accountId)
      resumed.push(run.id)
    }
    return resumed
  }

  status(accountId: string, runId: string): SyncRunSnapshot | undefined {
    const state = this.states.get(runId)
    if (state && state.run.accountId === accountId) return this.snapshot(state)
    const run = this.deps.runRepo.get(accountId, runId)
    return run ? this.snapshotFromRun(run) : undefined
  }

  private async transferPages(state: RunState): Promise<void> {
    if (this.deps.itemRepo.listPendingByRun) {
      while (!state.stop) {
        const pending = this.deps.itemRepo.listPendingByRun(state.run.accountId, state.run.id, PAGE_SIZE)
        if (pending.length === 0) return
        await this.transferPage(state, pending)
      }
      return
    }

    if (this.deps.itemRepo.listForRun) {
      const pending = this.deps.itemRepo.listForRun(state.run.accountId, state.run.id)
        .filter(item => item.state === 'pending')
      for (let offset = 0; offset < pending.length && !state.stop; offset += PAGE_SIZE) {
        await this.transferPage(state, pending.slice(offset, offset + PAGE_SIZE))
      }
      return
    }

    let cursor: string | undefined
    while (!state.stop) {
      const getCursorPage = this.deps.provider.getCursorPage
      if (!getCursorPage) throw new SyncDomainError('sync:engine_unavailable', 'cursor media listing is unavailable')
      const page = await getCursorPage(state.run.accountId, cursor, PAGE_SIZE)
      const candidates = this.deps.itemRepo.listPendingByRemoteIds(
        state.run.accountId,
        state.run.id,
        page.items.map(item => item.remoteId),
      )
      await this.transferPage(state, candidates)
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
  }

  private async transferPage(state: RunState, candidates: SyncItemRow[]): Promise<void> {
    let nextIndex = 0
    const worker = async (): Promise<void> => {
      while (!state.stop) {
        const item = candidates[nextIndex++]
        if (!item) return
        try {
          await this.transferItem(state, item)
        } catch (error) {
          this.pauseForError(state, error)
          return
        }
      }
    }
    const workers = Array.from({ length: Math.min(state.activeLimit, candidates.length) }, () => worker())
    await Promise.all(workers)
  }

  private async transferItem(state: RunState, item: SyncItemRow): Promise<void> {
    state.currentFilename = item.filename
    const targetPath = join(state.run.targetDir, item.relativePath)
    state.inFlightBytes.set(item.remoteId, 0)
    for (let retry = 0; retry <= RETRY_DELAYS_MS.length; retry++) {
      try {
        const stream = await this.deps.provider.downloadOriginal(item.remoteId)
        const result = await this.deps.fileWriter.write(stream, targetPath, {
          stagingDirectory: stagingDirectoryFor(state.run.targetDir, state.run.id),
          overwrite: true,
          onProgress: bytesWritten => {
            state.inFlightBytes.set(item.remoteId, bytesWritten)
            state.downloadedBytes = state.completedBytes + sumInFlight(state.inFlightBytes)
            this.persistProgress(state)
          },
        })
        state.inFlightBytes.delete(item.remoteId)
        try {
          this.deps.itemRepo.completeTransfer(
            state.run.accountId,
            item.remoteId,
            result.path,
            this.now().toISOString(),
          )
        } catch {
          throw new SyncDomainError('sync:persistence_failed', 'sync completion could not be persisted')
        }
        state.completedBytes += result.bytesWritten
        state.downloadedBytes = state.completedBytes + sumInFlight(state.inFlightBytes)
        state.completedFiles++
        this.persistProgress(state)
        return
      } catch (error) {
        state.inFlightBytes.delete(item.remoteId)
        state.downloadedBytes = state.completedBytes + sumInFlight(state.inFlightBytes)
        const code = errorCode(error)
        if (isPauseError(code)) throw error
        if (!TEMPORARY_ERROR_CODES.has(code) || retry === RETRY_DELAYS_MS.length) {
          state.failedFiles++
          this.deps.itemRepo.markFailed(state.run.accountId, item.remoteId, code, retry)
          this.persistProgress(state)
          return
        }
        if (code === 'engine_throttled') state.activeLimit = Math.max(1, state.activeLimit - 1)
        await this.sleep(RETRY_DELAYS_MS[retry])
      }
    }
  }

  private pauseForError(state: RunState, error: unknown): void {
    if (state.cancelled) return
    const code = errorCode(error)
    state.stop = true
    state.pauseReason = pauseReasonFor(code)
    state.status = 'paused'
    this.deps.runRepo.updateStatus(state.run.accountId, state.run.id, 'paused', {
      pauseReason: state.pauseReason,
      userPaused: state.pauseReason === 'user',
      errorCode: code,
      errorSummary: safeSummary(code),
    })
  }

  private async finish(state: RunState): Promise<SyncRunSnapshot> {
    if (state.cancelled) {
      this.deps.runRepo.updateStatus(state.run.accountId, state.run.id, 'cancelled', { finishedAt: this.now().toISOString(), userPaused: true })
    } else if (state.pauseReason) {
      // pauseForError already persisted the status; user pause is also intentionally resumable.
    } else if (state.failedFiles > 0) {
      this.deps.runRepo.updateStatus(state.run.accountId, state.run.id, 'partial_failed', { finishedAt: this.now().toISOString() })
      state.status = 'partial_failed'
    } else {
      this.deps.runRepo.updateStatus(state.run.accountId, state.run.id, 'completed', { finishedAt: this.now().toISOString() })
      this.deps.profileRepo.markInitialSyncCompleted(state.run.accountId, this.now().toISOString())
      state.status = 'completed'
    }
    const latest = this.deps.runRepo.get(state.run.accountId, state.run.id)
    const snapshot = this.snapshot(state, latest)
    if (snapshot.status === 'completed' || snapshot.status === 'partial_failed') {
      this.deps.sendEvent?.(IPC_CHANNELS.SYNC_COMPLETE, {
        accountId: snapshot.accountId,
        runId: snapshot.id,
        status: snapshot.status,
        newFiles: snapshot.completedFiles,
        totalSize: snapshot.downloadedBytes,
        duration: Math.max(0, (this.now().getTime() - state.startedAt) / 1000),
        errors: snapshot.failedFiles,
      })
    } else if (snapshot.status === 'paused') {
      this.deps.sendEvent?.(IPC_CHANNELS.SYNC_PROGRESS, snapshot)
    }
    return snapshot
  }

  private persistProgress(state: RunState): void {
    this.deps.runRepo.updateCounters(state.run.accountId, state.run.id, {
      downloadedBytes: state.downloadedBytes,
      completedFiles: state.completedFiles,
      failedFiles: state.failedFiles,
    })
    this.deps.sendEvent?.(IPC_CHANNELS.SYNC_PROGRESS, this.snapshot(state))
  }

  private findRun(runId: string, accountId?: string): SyncRunRow | undefined {
    const known = this.states.get(runId)
    if (known) return known.run
    if (accountId) return this.deps.runRepo.get(accountId, runId)
    return this.deps.resolveRun?.(runId)
  }

  private snapshotFromRun(run: SyncRunRow): SyncRunSnapshot {
    return this.snapshot({
      run,
      status: run.status,
      completedFiles: run.completedFiles,
      failedFiles: run.failedFiles,
      downloadedBytes: run.downloadedBytes,
      completedBytes: run.downloadedBytes,
      inFlightBytes: new Map(),
      startedAt: Date.parse(run.startedAt) || this.now().getTime(),
      activeLimit: INITIAL_CONCURRENCY,
      stop: false,
      cancelled: run.status === 'cancelled',
    })
  }

  private snapshot(state: RunState, latest?: SyncRunRow): SyncRunSnapshot {
    const run = latest ?? state.run
    const elapsedSeconds = Math.max((this.now().getTime() - state.startedAt) / 1000, 0.001)
    const speed = state.downloadedBytes / elapsedSeconds
    return {
      id: run.id,
      accountId: run.accountId,
      mode: run.mode,
      status: state.status,
      ...(state.pauseReason ? { pauseReason: state.pauseReason } : {}),
      scannedFiles: run.scannedFiles,
      candidateFiles: run.candidateFiles,
      completedFiles: state.completedFiles,
      failedFiles: state.failedFiles,
      estimatedBytes: run.estimatedBytes,
      downloadedBytes: state.downloadedBytes,
      speed,
      eta: speed > 0 ? Math.max(0, (run.estimatedBytes - state.downloadedBytes) / speed) : 0,
      ...(state.currentFilename ? { currentFilename: state.currentFilename } : {}),
    }
  }
}

function sumInFlight(progress: ReadonlyMap<string, number>): number {
  let total = 0
  for (const bytes of progress.values()) total += bytes
  return total
}

function errorCode(error: unknown): string {
  if (error instanceof SyncDomainError) return error.code.startsWith('sync:') ? error.code.slice('sync:'.length) : error.code
  if (error instanceof Error && 'code' in error) {
    const code = (error as Error & { code?: unknown }).code
    if (typeof code === 'string' && code) return code
  }
  return error instanceof Error && error.name === 'Error' ? 'engine_request_failed' : 'engine_request_failed'
}

function isPauseError(code: string): boolean {
  return code.startsWith('auth:')
    || code.startsWith('engine_session_')
    || code === 'download:insufficient_space'
    || code === 'download:target_volume_changed'
    || code === 'EACCES'
    || code === 'EPERM'
    || code === 'ENOSPC'
}

function pauseReasonFor(code: string): SyncPauseReason {
  if (code.startsWith('auth:') || code.startsWith('engine_session_')) return 'session_expired'
  if (code === 'download:insufficient_space' || code === 'ENOSPC') return 'insufficient_space'
  if (code === 'download:target_volume_changed' || code === 'EACCES' || code === 'EPERM') return 'target_unavailable'
  return 'network'
}

function safeSummary(code: string): string {
  return `sync paused: ${code}`
}

async function defaultSleep(milliseconds: number): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, milliseconds))
}
