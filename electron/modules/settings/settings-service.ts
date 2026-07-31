/**
 * SettingsService：账号下载设置与全局主题/语言的应用层。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §10）：
 * - 下载相关设置（downloadDir / concurrency / syncFrequency）按 account_id 写入
 *   account_settings，禁止跨账号读写。
 * - 主题与语言为全局设置，写入 global_settings 并通过 onGlobalChange 立即回调，
 *   由上层（IPC 层）转发到渲染进程以应用 data-theme 与 i18n locale。
 * - concurrency 严格校验在 [MIN_CONCURRENCY, MAX_CONCURRENCY]；syncFrequency 仅接受
 *   manual / daily / weekly；其余字段当前以默认值返回，待 schema 扩展后补齐持久化。
 */

import {
  MIN_CONCURRENCY,
  MAX_CONCURRENCY,
  DEFAULT_CONCURRENCY,
  MAX_RETRY_ATTEMPTS,
  DISK_SPACE_WARNING_DEFAULT_GB,
} from '@shared/constants'
import type { AccountSettings } from '@shared/ipc-types'
import type {
  SettingsRepository,
  SettingsInput,
  SettingsRow,
} from '@electron/database/repositories/settings-repo'

/** 同步频率枚举；与 account_settings.sync_frequency 列保持一致。 */
export type SyncFrequency = 'manual' | 'daily' | 'weekly'

/** 设置更新 patch；扩展 AccountSettings 以补充 syncFrequency（IPC 契约暂未包含）。 */
export interface SettingsUpdatePatch extends Partial<AccountSettings> {
  syncFrequency?: SyncFrequency
}

/** 全局设置（key-value）持久化抽象；生产侧由 global_settings 表实现。 */
export interface GlobalSettingsSource {
  get(key: string): string | undefined
  set(key: string, value: string): void
}

/** 主题/语言变更 patch；由 onGlobalChange 回调向上层通知。 */
export interface GlobalChangePatch {
  theme?: AccountSettings['theme']
  language?: AccountSettings['language']
}

/** SettingsService 构造依赖；以接口形式约束，便于测试注入 mock。 */
export interface SettingsServiceDeps {
  settingsRepo: Pick<SettingsRepository, 'get' | 'upsert'>
  globalSettings: GlobalSettingsSource
  /** 主题或语言更新后触发；上层可据此推送事件到渲染进程。 */
  onGlobalChange?: (patch: GlobalChangePatch) => void
}

const VALID_FREQUENCIES: readonly SyncFrequency[] = ['manual', 'daily', 'weekly']
const DEFAULT_THEME: AccountSettings['theme'] = 'system'
const DEFAULT_LANGUAGE: AccountSettings['language'] = 'zh-CN'

export class SettingsService {
  private readonly deps: SettingsServiceDeps

  constructor(deps: SettingsServiceDeps) {
    this.deps = deps
  }

  /** 读取账号设置：合并 account_settings 行与 global theme/language。 */
  get(accountId: string): AccountSettings {
    const row = this.deps.settingsRepo.get(accountId)
    const theme = this.readGlobal<AccountSettings['theme']>('theme', DEFAULT_THEME)
    const language = this.readGlobal<AccountSettings['language']>(
      'language',
      DEFAULT_LANGUAGE,
    )
    return {
      downloadDir: row?.downloadDir ?? '',
      directoryStructure: row?.directoryStructure ?? 'year-month',
      concurrency: row?.concurrency ?? DEFAULT_CONCURRENCY,
      autoRetry: true,
      maxRetryAttempts: MAX_RETRY_ATTEMPTS,
      resumeDownloads: true,
      rememberLogin: true,
      tlsValidation: true,
      diskSpaceWarning: DISK_SPACE_WARNING_DEFAULT_GB,
      language,
      theme,
    }
  }

  /**
   * 更新设置：
   * - 校验 concurrency / syncFrequency 范围。
   * - 主题/语言写入 global_settings 并立即触发 onGlobalChange。
   * - 下载设置写入 account_settings（按 accountId 隔离），保留未涉及的字段。
   */
  update(accountId: string, patch: SettingsUpdatePatch): void {
    if (patch.concurrency !== undefined) {
      this.assertConcurrency(patch.concurrency)
    }
    if (patch.syncFrequency !== undefined) {
      this.assertSyncFrequency(patch.syncFrequency)
    }

    this.applyGlobalPatch(patch)

    const hasAccountFields =
      patch.downloadDir !== undefined ||
      patch.directoryStructure !== undefined ||
      patch.concurrency !== undefined ||
      patch.syncFrequency !== undefined
    if (hasAccountFields) {
      const existing = this.deps.settingsRepo.get(accountId)
      const input: SettingsInput = {
        downloadDir: patch.downloadDir ?? existing?.downloadDir ?? '',
        directoryStructure:
          patch.directoryStructure ?? existing?.directoryStructure ?? 'year-month',
        concurrency: patch.concurrency ?? existing?.concurrency,
        syncFrequency: patch.syncFrequency ?? existing?.syncFrequency,
        lastSyncAt: existing?.lastSyncAt,
      }
      this.deps.settingsRepo.upsert(accountId, input)
    }
  }

  private applyGlobalPatch(patch: SettingsUpdatePatch): void {
    const globalPatch: GlobalChangePatch = {}
    if (patch.theme !== undefined) {
      this.deps.globalSettings.set('theme', patch.theme)
      globalPatch.theme = patch.theme
    }
    if (patch.language !== undefined) {
      this.deps.globalSettings.set('language', patch.language)
      globalPatch.language = patch.language
    }
    if (Object.keys(globalPatch).length > 0) {
      this.deps.onGlobalChange?.(globalPatch)
    }
  }

  private readGlobal<T extends string>(
    key: string,
    fallback: T,
  ): T {
    const raw = this.deps.globalSettings.get(key)
    return (raw as T | undefined) ?? fallback
  }

  private assertConcurrency(value: number): void {
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < MIN_CONCURRENCY ||
      value > MAX_CONCURRENCY
    ) {
      throw new Error(
        `concurrency must be an integer between ${MIN_CONCURRENCY} and ${MAX_CONCURRENCY}`,
      )
    }
  }

  private assertSyncFrequency(value: SyncFrequency): void {
    if (!VALID_FREQUENCIES.includes(value)) {
      throw new Error(
        `syncFrequency must be one of: ${VALID_FREQUENCIES.join(', ')}`,
      )
    }
  }
}

/** 重新导出 SettingsRow 便于上层使用。 */
export type { SettingsRow }
