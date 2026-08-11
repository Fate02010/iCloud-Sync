import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { IPC_CHANNELS } from '@shared/constants'
import type { DiskSpaceInfo } from '@shared/ipc-types'
import type { SyncProfileRow } from '@electron/database/repositories/sync-profile-repo'
import type { SyncRunRow } from '@electron/database/repositories/sync-run-repo'
import { assertEnoughSpace, assertMatchingVolume, calculateReserveBytes } from '@electron/modules/system/download-target-policy'
import { resolveSyncRelativePath } from './sync-file-layout'
import {
  SyncDomainError,
  type SyncCursorMediaItem,
  type SyncMode,
  type SyncPreparation,
  type SyncScannerDeps,
} from './sync-types'

const CURSOR_PAGE_SIZE = 100

export class SyncScanner {
  private readonly now: () => Date
  private readonly exists: (path: string) => Promise<boolean>
  private readonly fileSize: (path: string) => Promise<number | undefined>

  constructor(private readonly deps: SyncScannerDeps) {
    this.now = deps.now ?? (() => new Date())
    this.exists = deps.exists ?? defaultExists
    this.fileSize = deps.fileSize ?? defaultFileSize
  }

  async prepare(accountId: string, mode: SyncMode): Promise<SyncPreparation> {
    const profile = this.requireProfile(accountId)
    const runId = randomUUID()
    const claimed = this.deps.runRepo.createIfNoActive({
      id: runId,
      accountId,
      mode,
      status: 'scanning',
      targetDir: profile.targetDir,
      targetVolumeIdentity: profile.targetVolumeIdentity,
    })
    if (!claimed.created && claimed.run.status !== 'awaiting_confirmation') {
      throw new SyncDomainError('sync:run_active', 'a sync run is already active for this account')
    }
    try {
      const disk = await this.validateRunTarget(claimed.run)
      if (!claimed.created) return await this.reusePreparation(claimed.run, disk)
      return await this.scanNewRun(claimed.run, disk)
    } catch (error) {
      if (claimed.created) this.cancelFailedPreparation(claimed.run, error)
      throw error
    }
  }

  private requireProfile(accountId: string): SyncProfileRow {
    const profile = this.deps.profileRepo.get(accountId)
    if (!profile?.targetDir) {
      throw new SyncDomainError('sync:target_not_configured', 'sync target is not configured')
    }
    return profile
  }

  private async validateRunTarget(run: SyncRunRow): Promise<DiskSpaceInfo> {
    this.deps.systemService.assertWritable(run.targetDir)
    const actualVolume = await this.deps.systemService.getVolumeIdentity(run.targetDir)
    assertMatchingVolume(run.targetVolumeIdentity, actualVolume)
    return await this.deps.systemService.getDiskSpace(run.targetDir)
  }

  private cancelFailedPreparation(run: SyncRunRow, error: unknown): void {
    this.deps.runRepo.updateStatus(run.accountId, run.id, 'cancelled', {
      pauseReason: null,
      userPaused: false,
      errorCode: safePreparationErrorCode(error),
      errorSummary: null,
      finishedAt: this.now().toISOString(),
    })
  }

  private async reusePreparation(run: SyncRunRow, disk: DiskSpaceInfo): Promise<SyncPreparation> {
    if (run.status !== 'awaiting_confirmation') {
      throw new SyncDomainError('sync:run_active', 'a sync run is already active for this account')
    }
    const overwriteExtraBytes = run.mode === 'overwrite'
      ? await this.maximumExistingSize(run)
      : 0
    const reserveBytes = calculateReserveBytes(disk.total)
    assertEnoughSpace(disk.free, run.estimatedBytes + overwriteExtraBytes, disk.total)
    return {
      runId: run.id,
      mode: run.mode,
      status: 'awaiting_confirmation',
      scannedFiles: run.scannedFiles,
      candidateFiles: run.candidateFiles,
      candidatePhotos: run.candidatePhotos,
      candidateVideos: run.candidateVideos,
      estimatedBytes: run.estimatedBytes,
      targetFreeBytes: disk.free,
      reserveBytes,
      overwriteExtraBytes,
    }
  }

  private async maximumExistingSize(run: SyncRunRow): Promise<number> {
    const sizes = await Promise.all(
      this.deps.itemRepo.listForRun(run.accountId, run.id)
        .map(item => this.fileSize(join(run.targetDir, item.relativePath))),
    )
    return Math.max(0, ...sizes.map(size => size ?? 0))
  }

  private async scanNewRun(run: SyncRunRow, disk: DiskSpaceInfo): Promise<SyncPreparation> {
    const accountId = run.accountId
    const runId = run.id
    const mode = run.mode

    const occupied = new Set(this.deps.itemRepo.listRelativePaths?.(accountId) ?? [])
    const appleId = this.deps.appleIdForAccount(accountId)
    const seenRemoteIds = new Set<string>()
    let cursor: string | undefined
    let scannedFiles = 0
    let candidateFiles = 0
    let candidatePhotos = 0
    let candidateVideos = 0
    let estimatedBytes = 0
    let overwriteExtraBytes = 0

    const consumePage = async (items: SyncCursorMediaItem[]): Promise<void> => {
      for (const media of items) {
        if (seenRemoteIds.has(media.remoteId)) continue
        seenRemoteIds.add(media.remoteId)
        const existing = this.deps.itemRepo.get(accountId, media.remoteId)
        const relativePath = existing?.relativePath ?? resolveSyncRelativePath({
          appleId,
          filename: media.filename,
          takenAt: media.takenAt,
          remoteId: media.remoteId,
          directoryStructure: 'year-month',
          occupied,
        })
        const finalPath = join(run.targetDir, relativePath)
        const existingSize = existing?.state === 'completed' ? await this.fileSize(finalPath) : undefined
        const validCompleted = existing?.state === 'completed'
          && existingSize !== undefined
          && existingSize === media.fileSize
        const candidate = mode === 'overwrite' || !validCompleted
        this.deps.itemRepo.upsertScanned(accountId, {
          remoteId: media.remoteId,
          filename: media.filename,
          fileType: media.fileType,
          fileSize: media.fileSize,
          takenAt: media.takenAt,
          relativePath,
          state: candidate ? 'pending' : 'completed',
          candidateRunId: candidate ? runId : null,
        })
        occupied.add(relativePath)
        scannedFiles++
        if (candidate) {
          candidateFiles++
          estimatedBytes += media.fileSize
          overwriteExtraBytes = Math.max(overwriteExtraBytes, existingSize ?? 0)
          if (media.fileType === 'photo') candidatePhotos++
          else candidateVideos++
        }
      }
      this.deps.runRepo.updateCounters(accountId, runId, {
        scannedFiles,
        candidateFiles,
        candidatePhotos,
        candidateVideos,
        estimatedBytes,
      })
      this.emitProgress(accountId, runId, scannedFiles, candidateFiles)
    }

    if (this.deps.catalogCoordinator) {
      const scan = await this.deps.catalogCoordinator.startFullScan(
        accountId,
        items => consumePage(items),
      )
      if (scan.status !== 'complete') {
        throw new SyncDomainError('sync:catalog_incomplete', 'catalog scan did not complete')
      }
    } else {
      while (true) {
        const page = await this.getPage(accountId, cursor)
        await consumePage(page.items)
        if (!page.nextCursor) break
        cursor = page.nextCursor
      }
    }

    const reserveBytes = calculateReserveBytes(disk.total)
    assertEnoughSpace(disk.free, estimatedBytes + (mode === 'overwrite' ? overwriteExtraBytes : 0), disk.total)
    this.deps.runRepo.updateStatus(accountId, runId, 'awaiting_confirmation', {
      pauseReason: null,
      errorCode: null,
      errorSummary: null,
    })
    return {
      runId,
      mode,
      status: 'awaiting_confirmation',
      scannedFiles,
      candidateFiles,
      candidatePhotos,
      candidateVideos,
      estimatedBytes,
      targetFreeBytes: disk.free,
      reserveBytes,
      overwriteExtraBytes,
    }
  }

  private async getPage(accountId: string, cursor: string | undefined) {
    const getCursorPage = this.deps.provider.getCursorPage
    if (!getCursorPage) {
      throw new SyncDomainError('sync:engine_unavailable', 'cursor media listing is unavailable')
    }
    return getCursorPage.call(this.deps.provider, accountId, cursor, CURSOR_PAGE_SIZE)
  }

  private emitProgress(accountId: string, runId: string, scannedFiles: number, candidateFiles: number): void {
    this.deps.sendEvent?.(IPC_CHANNELS.SYNC_PROGRESS, {
      accountId,
      runId,
      phase: 'scanning',
      scannedFiles,
      candidateFiles,
    })
  }
}

async function defaultExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function defaultFileSize(path: string): Promise<number | undefined> {
  try {
    return (await stat(path)).size
  } catch {
    return undefined
  }
}

function safePreparationErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object' || !('code' in error)) return 'sync:catalog_scan_failed'
  const code = String(error.code)
  return /^[a-z0-9:_-]{1,64}$/i.test(code) ? code : 'sync:catalog_scan_failed'
}
