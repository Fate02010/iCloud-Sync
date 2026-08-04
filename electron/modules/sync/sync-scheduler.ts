import type { SyncFrequency, SyncMode, SyncProfile } from '@shared/ipc-types'

export interface SyncSchedulerManager {
  /** Preferred entry point when the manager owns scan/confirm policy. */
  runScheduled?(accountId: string): Promise<void>
  /** Fallback entry points keep the scheduler useful in isolated tests and fakes. */
  prepare?(accountId: string, mode: SyncMode): Promise<{ runId: string; candidateFiles: number }>
  confirmRun?(accountId: string, runId: string): Promise<unknown>
}
export interface SyncSchedulerDownloadState {
  hasActiveTask(accountId: string): boolean
}

export interface SyncSchedulerDeps {
  syncManager: SyncSchedulerManager
  downloads?: SyncSchedulerDownloadState
  hasActiveWork?: (accountId: string) => boolean
  now?: () => Date
  setTimeout?: (handler: () => void, timeout: number) => ReturnType<typeof setTimeout>
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void
  onError?: (accountId: string, error: unknown) => void
}

export type SchedulerProfile = Pick<SyncProfile, 'accountId' | 'syncFrequency'>

const INTERVAL_MS: Record<Exclude<SyncFrequency, 'manual'>, number> = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
}

/**
 * Runs only incremental syncs. A selected-download task always wins; a due
 * trigger is remembered and consumed once that task settles.
 */
export class SyncScheduler {
  private readonly now: () => Date
  private readonly setTimer: NonNullable<SyncSchedulerDeps['setTimeout']>
  private readonly clearTimer: NonNullable<SyncSchedulerDeps['clearTimeout']>
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly profiles = new Map<string, SchedulerProfile>()
  private readonly pending = new Set<string>()
  private readonly active = new Set<string>()

  constructor(private readonly deps: SyncSchedulerDeps) {
    this.now = deps.now ?? (() => new Date())
    this.setTimer = deps.setTimeout ?? ((handler, timeout) => setTimeout(handler, timeout))
    this.clearTimer = deps.clearTimeout ?? ((timer) => clearTimeout(timer))
  }

  start(profile?: SchedulerProfile | readonly SchedulerProfile[]): void {
    this.stop()
    const profiles = profile === undefined ? [] : Array.isArray(profile) ? profile : [profile]
    for (const item of profiles) this.schedule(item)
  }

  schedule(profile: SchedulerProfile): void {
    this.profiles.set(profile.accountId, profile)
    this.clearAccountTimer(profile.accountId)
    if (profile.syncFrequency === 'manual') return
    const delay = INTERVAL_MS[profile.syncFrequency]
    const timer = this.setTimer(() => {
      void this.trigger(profile.accountId)
    }, delay)
    this.timers.set(profile.accountId, timer)
  }

  stop(): void {
    for (const timer of this.timers.values()) this.clearTimer(timer)
    this.timers.clear()
    this.profiles.clear()
    this.pending.clear()
    this.active.clear()
  }

  async trigger(accountId: string): Promise<void> {
    const profile = this.profiles.get(accountId)
    if (!profile || profile.syncFrequency === 'manual') return
    if (this.hasActiveWork(accountId)) {
      this.pending.add(accountId)
      return
    }
    if (this.active.has(accountId)) return
    this.active.add(accountId)
    try {
      if (this.deps.syncManager.runScheduled) {
        await this.deps.syncManager.runScheduled(accountId)
      } else if (this.deps.syncManager.prepare) {
        const preparation = await this.deps.syncManager.prepare(accountId, 'incremental')
        if (preparation.candidateFiles > 0 && this.deps.syncManager.confirmRun) {
          await this.deps.syncManager.confirmRun(accountId, preparation.runId)
        }
      }
      this.pending.delete(accountId)
    } catch (error) {
      this.deps.onError?.(accountId, error)
    } finally {
      this.active.delete(accountId)
      this.reschedule(accountId)
    }
  }

  async onWorkSettled(accountId: string): Promise<void> {
    if (!this.pending.has(accountId) || this.hasActiveWork(accountId)) return
    await this.trigger(accountId)
  }

  setFrequency(profile: SchedulerProfile): void {
    this.schedule(profile)
  }

  isPending(accountId: string): boolean {
    return this.pending.has(accountId)
  }

  nextRunAt(accountId: string): Date | undefined {
    const profile = this.profiles.get(accountId)
    if (!profile || profile.syncFrequency === 'manual') return undefined
    return new Date(this.now().getTime() + INTERVAL_MS[profile.syncFrequency])
  }

  private reschedule(accountId: string): void {
    const profile = this.profiles.get(accountId)
    if (profile) this.schedule(profile)
  }

  private clearAccountTimer(accountId: string): void {
    const timer = this.timers.get(accountId)
    if (timer !== undefined) {
      this.clearTimer(timer)
      this.timers.delete(accountId)
    }
  }

  private hasActiveWork(accountId: string): boolean {
    return this.deps.hasActiveWork?.(accountId)
      ?? this.deps.downloads?.hasActiveTask(accountId)
      ?? false
  }
}
