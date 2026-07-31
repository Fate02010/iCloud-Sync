/** macOS 整库独立文件备份的运行期协调器。 */

import type { Logger } from '@electron/utils/logger'
import type {
  DirectBackupRun,
  DirectBackupStartInput,
  IcloudPdBackupAgent,
} from './direct-backup-agent'
import {
  DownloadTargetPolicyError,
  assertEnoughSpace,
  assertMatchingVolume,
} from '@electron/modules/system/download-target-policy'

export type DirectBackupState =
  | 'idle'
  | 'running'
  | 'waiting_for_volume'
  | 'waiting_for_space'
  | 'stopped'
  | 'failed'

export interface DirectBackupStatus {
  state: DirectBackupState
  volumeIdentity?: string
}

export interface DirectBackupRequest extends DirectBackupStartInput {
  accountId: string
}

export interface DirectBackupSystemService {
  assertWritable(path: string): void
  getDiskSpace(path: string): Promise<{ total: number; free: number; used: number }>
  getVolumeIdentity(path: string): Promise<string>
}

export interface DirectBackupManagerOptions {
  platform: string
  agent: Pick<IcloudPdBackupAgent, 'start'>
  systemService: DirectBackupSystemService
  logger: Logger
  monitorIntervalMs?: number
  schedule?: (check: () => void, intervalMs: number) => unknown
  cancelSchedule?: (handle: unknown) => void
}

interface ActiveBackup {
  request: DirectBackupStartInput
  targetDir: string
  volumeIdentity: string
  run: DirectBackupRun
  state: DirectBackupState
  stopping: boolean
}

export class DirectBackupManagerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DirectBackupManagerError'
  }
}

/**
 * 只管理一个真实的外部下载进程，不转存其输出；目标卷失配时主动停止。
 */
export class DirectBackupManager {
  private readonly activeBackups = new Map<string, ActiveBackup>()
  private readonly monitorHandles = new Map<string, unknown>()

  constructor(private readonly options: DirectBackupManagerOptions) {}

  async start(request: DirectBackupRequest): Promise<void> {
    if (this.options.platform !== 'darwin') {
      throw new DirectBackupManagerError('direct backup is currently available only on macOS')
    }
    if (this.activeBackups.has(request.accountId)) {
      throw new DirectBackupManagerError('direct backup is already running for this account')
    }

    this.options.systemService.assertWritable(request.targetDir)
    const [disk, volumeIdentity] = await Promise.all([
      this.options.systemService.getDiskSpace(request.targetDir),
      this.options.systemService.getVolumeIdentity(request.targetDir),
    ])
    // 整库首次同步前无法可靠得到远端总大小，仍必须保留目标卷安全余量。
    assertEnoughSpace(disk.free, 0, disk.total)

    const run = await this.options.agent.start(request)
    const active: ActiveBackup = {
      request,
      targetDir: request.targetDir,
      volumeIdentity,
      run,
      state: 'running',
      stopping: false,
    }
    this.activeBackups.set(request.accountId, active)
    this.watchRun(request.accountId, active, run)
    this.startMonitoring(request.accountId)
    this.options.logger.info('direct backup agent started', {
      module: 'direct-backup',
      outcome: 'success',
    })
  }

  async status(accountId: string): Promise<DirectBackupStatus> {
    const active = this.activeBackups.get(accountId)
    if (!active) return { state: 'idle' }
    if (active.state === 'waiting_for_volume' || active.state === 'waiting_for_space') {
      await this.tryResume(accountId, active)
    }
    if (active.state !== 'running') {
      return { state: active.state, volumeIdentity: active.volumeIdentity }
    }

    try {
      const actualVolume = await this.options.systemService.getVolumeIdentity(active.targetDir)
      assertMatchingVolume(active.volumeIdentity, actualVolume)
      const disk = await this.options.systemService.getDiskSpace(active.targetDir)
      assertEnoughSpace(disk.free, 0, disk.total)
    } catch (error) {
      active.stopping = true
      active.run.stop()
      active.state = isInsufficientSpace(error) ? 'waiting_for_space' : 'waiting_for_volume'
      this.options.logger.warn('direct backup paused because target is unavailable', {
        module: 'direct-backup',
      })
    }
    return { state: active.state, volumeIdentity: active.volumeIdentity }
  }

  stop(accountId: string): void {
    const active = this.activeBackups.get(accountId)
    if (!active) return
    active.stopping = true
    if (active.state === 'running') active.run.stop()
    this.activeBackups.delete(accountId)
    this.stopMonitoring(accountId)
  }

  /** 应用退出时停止所有代理，避免失去目标卷与空间监控后继续写入。 */
  stopAll(): void {
    for (const accountId of [...this.activeBackups.keys()]) {
      this.stop(accountId)
    }
  }

  private handleExit(
    accountId: string,
    active: ActiveBackup,
    run: DirectBackupRun,
    exitCode: number | null,
  ): void {
    if (this.activeBackups.get(accountId) !== active || active.run !== run) return
    if (
      active.stopping ||
      active.state === 'waiting_for_volume' ||
      active.state === 'waiting_for_space' ||
      active.state === 'stopped'
    ) return
    active.state = 'failed'
    this.stopMonitoring(accountId)
    this.options.logger.warn('direct backup agent exited unexpectedly', {
      module: 'direct-backup',
      exitCode: exitCode ?? 'signal',
    })
  }

  private async tryResume(accountId: string, active: ActiveBackup): Promise<void> {
    try {
      const [actualVolume, disk] = await Promise.all([
        this.options.systemService.getVolumeIdentity(active.targetDir),
        this.options.systemService.getDiskSpace(active.targetDir),
      ])
      assertMatchingVolume(active.volumeIdentity, actualVolume)
      assertEnoughSpace(disk.free, 0, disk.total)

      const run = await this.options.agent.start(active.request)
      if (this.activeBackups.get(accountId) !== active) {
        run.stop()
        return
      }
      active.run = run
      active.stopping = false
      active.state = 'running'
      this.watchRun(accountId, active, run)
      this.options.logger.info('direct backup agent resumed', {
        module: 'direct-backup',
        outcome: 'success',
      })
    } catch (error) {
      active.state = isInsufficientSpace(error) ? 'waiting_for_space' : 'waiting_for_volume'
    }
  }

  private watchRun(accountId: string, active: ActiveBackup, run: DirectBackupRun): void {
    run.onExit((exitCode) => this.handleExit(accountId, active, run, exitCode))
  }

  private startMonitoring(accountId: string): void {
    if (this.monitorHandles.has(accountId)) return
    const intervalMs = this.options.monitorIntervalMs ?? 30_000
    const schedule = this.options.schedule ?? ((check, interval) => setInterval(check, interval))
    this.monitorHandles.set(accountId, schedule(() => { void this.status(accountId) }, intervalMs))
  }

  private stopMonitoring(accountId: string): void {
    const handle = this.monitorHandles.get(accountId)
    if (handle === undefined) return
    const cancel = this.options.cancelSchedule ?? ((timer: unknown) => clearInterval(timer as ReturnType<typeof setInterval>))
    cancel(handle)
    this.monitorHandles.delete(accountId)
  }
}

function isInsufficientSpace(error: unknown): boolean {
  return error instanceof DownloadTargetPolicyError && error.code === 'download:insufficient_space'
}
