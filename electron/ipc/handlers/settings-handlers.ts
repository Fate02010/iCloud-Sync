/**
 * settings-handlers：账号设置 IPC 通道（get / update）。
 *
 * - get 返回当前账号的设置（SettingsRow 映射到 AccountSettings）。
 * - update 接受 Partial<AccountSettings>，校验 concurrency 范围 [1,5] 后合并到现有设置。
 *
 * 注意：AccountSettings（IPC 契约）与 SettingsRow（DB schema）字段不完全一致；
 * 缺失字段使用默认值。完整字段对齐待后续迭代补齐。
 */

import type { RegisterFn, HandlerDeps } from '../register-handlers'
import {
  requireCurrentAccount,
  requireConcurrency,
  HandlerError,
} from '../register-handlers'
import { IPC_CHANNELS } from '@shared/constants'
import type { AccountSettings } from '@shared/ipc-types'
import { isTheme } from '@shared/theme'
import type { SettingsRow } from '@electron/database/repositories/settings-repo'

const DIRECTORY_STRUCTURES = ['year', 'year-month', 'year-month-day', 'flat'] as const

export function registerSettingsHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.SETTINGS_GET, () => {
    const account = requireCurrentAccount(deps)
    const row = deps.settingsRepo.get(account.id)
    return mapSettingsRow(row)
  })

  register(IPC_CHANNELS.SETTINGS_UPDATE, async (_event, partial: unknown) => {
    const account = requireCurrentAccount(deps)
    if (!partial || typeof partial !== 'object') {
      throw new HandlerError('settings:invalid_request', 'settings must be an object')
    }
    const obj = partial as Partial<AccountSettings>
    if (obj.concurrency !== undefined) {
      requireConcurrency(obj.concurrency, 'settings:invalid_request')
    }
    if (
      obj.directoryStructure !== undefined &&
      !DIRECTORY_STRUCTURES.includes(obj.directoryStructure)
    ) {
      throw new HandlerError(
        'settings:invalid_request',
        'directoryStructure must be a supported layout',
      )
    }
    if (obj.theme !== undefined && !isTheme(obj.theme)) {
      throw new HandlerError(
        'settings:invalid_request',
        'theme must be a supported appearance',
      )
    }
    const existing = deps.settingsRepo.get(account.id)
    deps.settingsRepo.upsert(account.id, {
      downloadDir: obj.downloadDir ?? existing?.downloadDir ?? '',
      directoryStructure: obj.directoryStructure ?? existing?.directoryStructure,
      concurrency: obj.concurrency ?? existing?.concurrency,
      syncFrequency: existing?.syncFrequency,
      lastSyncAt: existing?.lastSyncAt,
      theme: obj.theme ?? existing?.theme,
      language: obj.language ?? existing?.language,
    })
  })
}

/** SettingsRow → AccountSettings；缺失字段填默认值。 */
function mapSettingsRow(row: SettingsRow | undefined): AccountSettings {
  return {
    downloadDir: row?.downloadDir ?? '',
    directoryStructure: row?.directoryStructure ?? 'year-month',
    concurrency: row?.concurrency ?? 3,
    autoRetry: true,
    maxRetryAttempts: 3,
    resumeDownloads: true,
    rememberLogin: true,
    tlsValidation: true,
    diskSpaceWarning: 10,
    language: row?.language ?? 'zh-CN',
    theme: row?.theme ?? 'system',
  }
}
