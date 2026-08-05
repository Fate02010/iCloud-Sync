import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { IPC_CHANNELS } from '@shared/constants'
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
    const profile = this.deps.profileRepo.get(accountId)
    if (!profile || !profile.targetDir) {
      throw new SyncDomainError('sync:target_not_configured', 'sync target is not configured')
    }
    this.deps.systemService.assertWritable(profile.targetDir)
    const actualVolume = await this.deps.systemService.getVolumeIdentity(profile.targetDir)
    assertMatchingVolume(profile.targetVolumeIdentity, actualVolume)
    const disk = await this.deps.systemService.getDiskSpace(profile.targetDir)
    const runId = randomUUID()
    this.deps.runRepo.create({
      id: runId,
      accountId,
      mode,
      status: 'scanning',
      targetDir: profile.targetDir,
      targetVolumeIdentity: profile.targetVolumeIdentity,
    })

    const occupied = new Set(this.deps.itemRepo.listRelativePaths?.(accountId) ?? [])
    const appleId = this.deps.appleIdForAccount(accountId)
    let cursor: string | undefined
    let scannedFiles = 0
    let candidateFiles = 0
    let candidatePhotos = 0
    let candidateVideos = 0
    let estimatedBytes = 0
    let overwriteExtraBytes = 0

    const consumePage = async (items: SyncCursorMediaItem[]): Promise<void> => {
      for (const media of items) {
        const existing = this.deps.itemRepo.get(accountId, media.remoteId)
        const relativePath = existing?.relativePath ?? resolveSyncRelativePath({
          appleId,
          filename: media.filename,
          takenAt: media.takenAt,
          remoteId: media.remoteId,
          directoryStructure: 'year-month',
          occupied,
        })
        const finalPath = join(profile.targetDir, relativePath)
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

    try {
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
    } catch (error) {
      this.deps.runRepo.updateStatus(accountId, runId, 'paused', {
        pauseReason: 'network',
        userPaused: false,
        errorCode: error instanceof SyncDomainError ? error.code : 'sync:catalog_scan_failed',
        errorSummary: error instanceof Error ? error.message : 'catalog scan failed',
      })
      throw error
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
