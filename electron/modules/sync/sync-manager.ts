/**
 * SyncManager：增量同步业务模块。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §6）：
 * - start 取远端全量列表，与本地 downloaded=1 的 remote ID 集合做差集；
 *   有新增时发 sync:preview 事件并保存待确认状态，无新增时直接发 sync:complete
 *   （不打扰用户、不进入预览态）。
 * - confirm 对每个新照片 upsert 索引（downloaded=false），再调用 downloadEngine.createTask
 *   投递下载；返回 taskId 供上层跟踪。
 * - runScheduled 是定时入口：若有活跃下载任务则登记 pendingSchedule 并延后；
 *   否则执行 start + 自动 confirm；最终通过 scheduleNext 计算 nextSyncAt 并回写 lastSyncAt。
 * - nextSyncAt 返回 ISO 字符串；manual 频率或从未调度时返回 undefined。
 */

import { IPC_CHANNELS } from '@shared/constants'
import type { SyncPreview, SyncResult, PhotoMetadata } from '@shared/ipc-types'
import type { SettingsRow } from '@electron/database/repositories/settings-repo'
import { toPhotoIndexInput } from '@electron/modules/photo/photo-types'
import {
  SyncDomainError,
  type SyncManagerDeps,
  type SyncScanResult,
  type SyncRunSnapshot,
} from './sync-types'
import type { SyncMode, SyncPreparation } from './sync-types'
import type { SyncFrequency } from '@shared/ipc-types'
import { SyncScanner } from './sync-scanner'
import { SyncTransferRunner } from './sync-transfer-runner'
import {
  SYNC_PREVIEW_LIMIT,
  SYNC_FETCH_PAGE_SIZE,
  SYNC_INTERVAL_MS,
} from './sync-types'

export class SyncManager {
  private readonly deps: SyncManagerDeps
  private readonly now: () => Date
  private readonly scanner?: SyncScanner
  private readonly transferRunner?: SyncTransferRunner
  private readonly preparedRuns = new Map<string, string>()

  /** 各账号待确认的扫描结果（start 后、confirm 前保存）。 */
  private readonly pendingScans = new Map<string, SyncScanResult>()
  /** 因活跃下载而延后的定时同步标记；下次 runScheduled 时若下载完成则自动执行。 */
  private readonly pendingSchedule = new Map<string, boolean>()
  /** 各账号下次同步时间（ISO 字符串）。 */
  private readonly nextSyncMap = new Map<string, string>()

  constructor(deps: SyncManagerDeps) {
    this.deps = deps
    this.now = deps.now ?? (() => new Date())
    if (deps.profileRepo && deps.runRepo && deps.itemRepo && deps.systemService) {
      this.scanner = new SyncScanner({
        profileRepo: deps.profileRepo,
        runRepo: deps.runRepo,
        itemRepo: deps.itemRepo,
        provider: deps.provider,
        systemService: deps.systemService,
        appleIdForAccount: deps.appleIdForAccount ?? ((accountId) => deps.accountRepo?.findById(accountId)?.appleId ?? accountId),
        sendEvent: deps.sendEvent,
        now: deps.now,
        catalogCoordinator: deps.catalogCoordinator,
      })
    }
    if (deps.profileRepo && deps.runRepo && deps.itemRepo && deps.systemService && deps.fileWriter
      && deps.provider.downloadOriginal && deps.provider.getSessionStatus) {
      this.transferRunner = new SyncTransferRunner({
        profileRepo: deps.profileRepo,
        runRepo: deps.runRepo,
        itemRepo: deps.itemRepo,
        provider: {
          getCursorPage: deps.provider.getCursorPage,
          downloadOriginal: deps.provider.downloadOriginal,
          getSessionStatus: deps.provider.getSessionStatus,
        },
        fileWriter: deps.fileWriter,
        systemService: deps.systemService,
        sendEvent: deps.sendEvent,
        now: deps.now,
      })
    }
  }

  /** 扫描完整云端图库并把候选项持久化到等待确认的运行记录。 */
  async prepare(accountId: string, mode?: SyncMode): Promise<SyncPreparation> {
    if (!this.scanner) {
      throw new Error('full-library sync is not configured')
    }
    const profile = this.deps.profileRepo?.get(accountId)
    const selectedMode = mode ?? (profile?.initialSyncCompleted ? 'incremental' : 'initial')
    const result = await this.scanner.prepare(accountId, selectedMode)
    this.preparedRuns.set(result.runId, accountId)
    return result
  }

  /** Return the account-scoped full-sync profile, if a target has been configured. */
  profile(accountId: string) {
    return this.deps.profileRepo?.get(accountId) ?? null
  }

  /** Configure the target volume without requiring a cloud session. */
  async configureTarget(accountId: string, targetDir: string) {
    if (!this.deps.profileRepo || !this.deps.systemService) {
      throw new Error('full-library sync is not configured')
    }
    this.deps.systemService.assertWritable(targetDir)
    const volumeIdentity = await this.deps.systemService.getVolumeIdentity(targetDir)
    const existing = this.deps.profileRepo.get(accountId)
    this.deps.profileRepo.upsert(accountId, {
      targetDir,
      targetVolumeIdentity: volumeIdentity,
      syncFrequency: existing?.syncFrequency ?? 'manual',
      initialSyncCompleted: existing?.initialSyncCompleted ?? false,
      lastSuccessAt: existing?.lastSuccessAt ?? null,
    })
    const profile = this.deps.profileRepo.get(accountId)
    if (!profile) throw new Error('sync target could not be persisted')
    return profile
  }

  /** Change automatic incremental cadence; manual is the default. */
  setFrequency(accountId: string, frequency: SyncFrequency) {
    if (!this.deps.profileRepo) throw new Error('full-library sync is not configured')
    const profile = this.deps.profileRepo.get(accountId)
    if (!profile) throw new Error('sync target is not configured')
    this.deps.profileRepo.updateFrequency(accountId, frequency)
    return this.deps.profileRepo.get(accountId) ?? profile
  }

  getFrequency(accountId: string): SyncFrequency {
    return this.deps.profileRepo?.get(accountId)?.syncFrequency ?? 'manual'
  }

  /** 确认一次已扫描运行并开始流式传输；旧版 accountId 确认路径仍由下方兼容逻辑处理。 */
  async confirmRun(runId: string): Promise<SyncRunSnapshot> {
    const accountId = this.preparedRuns.get(runId)
    if (!accountId) throw new Error(`sync run ${runId} is not awaiting confirmation`)
    return this.confirmRunForAccount(accountId, runId)
  }

  /** Confirm only a run belonging to the currently selected account. */
  async confirmRunForAccount(accountId: string, runId: string): Promise<SyncRunSnapshot> {
    if (!this.transferRunner) throw new Error('full-library sync transfer is not configured')
    const preparedAccountId = this.preparedRuns.get(runId)
    if (preparedAccountId && preparedAccountId !== accountId) {
      throw new Error('sync run does not belong to the current account')
    }
    if (!preparedAccountId) {
      const persisted = this.deps.runRepo?.get(accountId, runId)
      if (!persisted || persisted.status !== 'awaiting_confirmation') {
        throw new Error(`sync run ${runId} is not awaiting confirmation`)
      }
      this.preparedRuns.set(runId, accountId)
    }
    return (await this.transferRunner.run(runId, accountId)) as SyncRunSnapshot
  }

  async pause(accountId: string, runId: string): Promise<void> {
    if (!this.transferRunner) throw new Error('full-library sync transfer is not configured')
    await this.transferRunner.pause(accountId, runId)
  }

  async resume(accountId: string, runId: string): Promise<SyncRunSnapshot | undefined> {
    if (!this.transferRunner) throw new Error('full-library sync transfer is not configured')
    return this.transferRunner.resume(accountId, runId)
  }

  async cancel(accountId: string, runId: string): Promise<void> {
    if (!this.transferRunner) throw new Error('full-library sync transfer is not configured')
    await this.transferRunner.cancel(accountId, runId)
  }

  async retryFailed(accountId: string, runId: string): Promise<SyncRunSnapshot | undefined> {
    if (!this.transferRunner) throw new Error('full-library sync transfer is not configured')
    return this.transferRunner.retryFailed(accountId, runId)
  }

  status(accountId: string, runId: string): SyncRunSnapshot | undefined {
    return this.transferRunner?.status(accountId, runId)
  }

  async recover(accountId: string): Promise<string[]> {
    if (!this.transferRunner) return []
    return this.transferRunner.recover(accountId)
  }

  /**
   * 扫描远端列表并与本地已下载照片比对。
   * - 有新增：发 sync:preview 事件并保存待确认状态。
   * - 无新增：发 sync:complete 事件（newFiles=0），不进入预览态。
   */
  async start(accountId: string): Promise<SyncScanResult> {
    const downloadedIds = this.deps.photoSource.listDownloadedRemoteIds(accountId)
    const newPhotos: PhotoMetadata[] = []
    if (this.deps.catalogCoordinator) {
      const scan = await this.deps.catalogCoordinator.startFullScan(
        accountId,
        items => {
          newPhotos.push(...items.filter(photo => !downloadedIds.has(photo.remoteId)))
        },
      )
      if (scan.status !== 'complete') {
        throw new SyncDomainError('sync:catalog_incomplete', 'catalog scan did not complete')
      }
    } else {
      const remotePhotos = await this.deps.provider.getPhotoList(accountId, {
        page: 1,
        pageSize: SYNC_FETCH_PAGE_SIZE,
        accountId,
      })
      newPhotos.push(...remotePhotos.filter(photo => !downloadedIds.has(photo.remoteId)))
    }

    const uniquePhotos = uniqueByRemoteId(newPhotos)
    const totalSize = uniquePhotos.reduce((sum, p) => sum + p.fileSize, 0)
    const newPhotoCount = uniquePhotos.filter((p) => p.fileType === 'photo').length
    const newVideoCount = uniquePhotos.filter((p) => p.fileType === 'video').length
    const preview: SyncPreview = {
      accountId,
      newPhotos: newPhotoCount,
      newVideos: newVideoCount,
      totalSize,
    }

    const result: SyncScanResult = {
      preview,
      samplePhotos: uniquePhotos.slice(0, SYNC_PREVIEW_LIMIT),
      totalCount: uniquePhotos.length,
      newPhotos: uniquePhotos,
    }

    if (uniquePhotos.length === 0) {
      // 无新增：发完整结果事件但不打扰用户（UI 层据此显示"已是最新"提示，不弹通知）
      const completeEvent: SyncResult = {
        accountId,
        newFiles: 0,
        totalSize: 0,
        duration: 0,
        errors: 0,
      }
      this.deps.sendEvent(IPC_CHANNELS.SYNC_COMPLETE, completeEvent)
      this.pendingScans.delete(accountId)
    } else {
      this.pendingScans.set(accountId, result)
      this.deps.sendEvent(IPC_CHANNELS.SYNC_PREVIEW, preview)
    }

    return result
  }

  /**
   * 用户确认同步：upsert 索引并调用 DownloadEngine.createTask。
   * 没有待确认的扫描结果时抛错。
   */
  async confirm(accountId: string): Promise<string | SyncRunSnapshot> {
    if (!this.pendingScans.has(accountId) && this.preparedRuns.has(accountId)) {
      return this.confirmRun(accountId)
    }
    const scan = this.pendingScans.get(accountId)
    if (!scan) {
      throw new Error(`no pending sync to confirm for account ${accountId}`)
    }

    const settings = this.deps.settingsRepo.get(accountId)
    const targetDir = settings?.downloadDir ?? ''

    for (const photo of scan.newPhotos) {
      this.deps.photoSource.upsert(accountId, toPhotoIndexInput(photo))
    }

    const fileIds = scan.newPhotos.map((p) => p.id)
    const taskId = await this.deps.downloadEngine.createTask(
      accountId,
      fileIds,
      targetDir,
      settings?.directoryStructure,
    )

    this.pendingScans.delete(accountId)
    return taskId
  }

  /**
   * 定时同步入口：
   * - 若存在活跃下载任务，登记 pendingSchedule 并延后（不启动新下载）。
   * - 否则执行 start + 自动 confirm（若有新增）。
   * - 最终按频率计算 nextSyncAt 并回写 lastSyncAt。
   */
  async runScheduled(accountId: string): Promise<void> {
    const settings = this.deps.settingsRepo.get(accountId)
    const frequency = this.deps.profileRepo?.get(accountId)?.syncFrequency
      ?? settings?.syncFrequency
      ?? 'manual'

    if (this.deps.downloadEngine.hasActiveTask(accountId)) {
      this.pendingSchedule.set(accountId, true)
      this.scheduleNext(accountId, frequency, settings)
      return
    }

    const scan = await this.start(accountId)
    this.pendingSchedule.delete(accountId)

    if (scan.totalCount > 0) {
      await this.confirm(accountId)
    }

    this.scheduleNext(accountId, frequency, settings)
  }

  /** 下次同步时间（ISO 字符串）；manual 频率或未调度时返回 undefined。 */
  nextSyncAt(accountId: string): string | undefined {
    return this.nextSyncMap.get(accountId)
  }

  /** 计算 nextSyncAt 并回写 lastSyncAt；manual 频率清空调度。 */
  private scheduleNext(
    accountId: string,
    frequency: 'manual' | 'daily' | 'weekly',
    settings: SettingsRow | undefined,
  ): void {
    if (frequency === 'manual') {
      this.nextSyncMap.delete(accountId)
      return
    }

    const now = this.now()
    const next = new Date(now.getTime() + SYNC_INTERVAL_MS[frequency])
    this.nextSyncMap.set(accountId, next.toISOString())

    if (settings) {
      this.deps.settingsRepo.upsert(accountId, {
        downloadDir: settings.downloadDir,
        directoryStructure: settings.directoryStructure,
        concurrency: settings.concurrency,
        syncFrequency: frequency,
        lastSyncAt: now.toISOString(),
      })
    }
  }
}

function uniqueByRemoteId(photos: PhotoMetadata[]): PhotoMetadata[] {
  const unique = new Map<string, PhotoMetadata>()
  for (const photo of photos) {
    if (!unique.has(photo.remoteId)) unique.set(photo.remoteId, photo)
  }
  return [...unique.values()]
}

/** 重新导出 PhotoMetadata 便于上层使用。 */
export type { PhotoMetadata }
