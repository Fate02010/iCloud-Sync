/**
 * local-media-handlers：本地媒体库 IPC 通道。
 *
 * 渲染进程只能传递媒体 ID、筛选条件和确认口令；账号由主进程当前会话解析，
 * 本地路径由 LocalMediaManager 从 PhotoIndexRepository 读取。
 */

import type { LocalMediaListOptions } from '@shared/ipc-types'
import { IPC_CHANNELS } from '@shared/constants'
import type { HandlerDeps, RegisterFn } from '../register-handlers'
import {
  HandlerError,
  requireCurrentAccount,
  requireNonEmptyString,
  requirePositiveInt,
} from '../register-handlers'

const MAX_PAGE_SIZE = 100
const MAX_BATCH_SIZE = 500
const LOCAL_MEDIA_STATUSES = ['all', 'unknown', 'available', 'missing'] as const
const LOCAL_MEDIA_TYPES = ['all', 'photo', 'video'] as const
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function registerLocalMediaHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.LOCAL_MEDIA_LIST, async (_event, options: unknown) => {
    const account = requireCurrentAccount(deps)
    return await deps.localMedia.list(account.id, validateListOptions(options))
  })

  register(IPC_CHANNELS.LOCAL_MEDIA_SUMMARY, async () => {
    const account = requireCurrentAccount(deps)
    return await deps.localMedia.summary(account.id)
  })

  register(IPC_CHANNELS.LOCAL_MEDIA_SCAN, async (_event, fileIds: unknown) => {
    const account = requireCurrentAccount(deps)
    return await deps.localMedia.scan(account.id, validateOptionalIds(fileIds))
  })

  register(IPC_CHANNELS.LOCAL_MEDIA_REDOWNLOAD, async (_event, fileIds: unknown) => {
    const account = requireCurrentAccount(deps)
    return await deps.localMedia.redownload(account.id, validateIds(fileIds))
  })

  register(IPC_CHANNELS.LOCAL_MEDIA_CLEAR_RECORDS, async (_event, fileIds: unknown) => {
    const account = requireCurrentAccount(deps)
    return await deps.localMedia.clearRecords(account.id, validateIds(fileIds))
  })

  register(IPC_CHANNELS.LOCAL_MEDIA_TRASH, async (_event, fileIds: unknown) => {
    const account = requireCurrentAccount(deps)
    return await deps.localMedia.trash(account.id, validateIds(fileIds))
  })

  register(IPC_CHANNELS.LOCAL_MEDIA_DELETE_BOTH, async (_event, fileIds: unknown, confirmation: unknown) => {
    const account = requireCurrentAccount(deps)
    const ids = validateIds(fileIds)
    const confirmed = requireNonEmptyString(
      confirmation,
      'confirmation',
      'local-media:confirmation_invalid',
    )
    if (confirmed !== 'DELETE') {
      throw new HandlerError(
        'local-media:confirmation_invalid',
        'confirmation must exactly equal DELETE',
      )
    }
    return await deps.localMedia.deleteBoth(account.id, ids, confirmed)
  })

  register(IPC_CHANNELS.LOCAL_MEDIA_SHOW_IN_FOLDER, async (_event, fileId: unknown) => {
    const account = requireCurrentAccount(deps)
    const id = requireNonEmptyString(fileId, 'fileId', 'local-media:invalid_request')
    return await deps.localMedia.showInFolder(account.id, id)
  })

  register(IPC_CHANNELS.LOCAL_MEDIA_CAPABILITIES, async () => {
    const account = requireCurrentAccount(deps)
    return await deps.localMedia.capabilities(account.id)
  })
}

function validateListOptions(value: unknown): LocalMediaListOptions {
  if (!value || typeof value !== 'object') {
    throw new HandlerError('local-media:invalid_request', 'options must be an object')
  }
  const input = value as Partial<LocalMediaListOptions>
  const page = requirePositiveInt(input.page, 'page', 'local-media:invalid_request')
  const pageSize = requirePositiveInt(input.pageSize, 'pageSize', 'local-media:invalid_request')
  if (pageSize > MAX_PAGE_SIZE) {
    throw new HandlerError('local-media:invalid_request', `pageSize must be at most ${MAX_PAGE_SIZE}`)
  }
  const status = input.status ?? 'all'
  const type = input.type ?? 'all'
  if (!isLocalMediaStatus(status)) {
    throw new HandlerError('local-media:invalid_request', 'status must be a supported value')
  }
  if (!isLocalMediaType(type)) {
    throw new HandlerError('local-media:invalid_request', 'type must be a supported value')
  }
  const dateRange = validateDateRange(input.dateFrom, input.dateTo)
  return { page, pageSize, status, type, ...dateRange }
}

function validateDateRange(dateFrom: unknown, dateTo: unknown): Pick<LocalMediaListOptions, 'dateFrom' | 'dateTo'> {
  if (dateFrom === undefined && dateTo === undefined) return {}
  if (!isUtcDay(dateFrom) || !isUtcDay(dateTo) || dateFrom >= dateTo) {
    throw new HandlerError(
      'local-media:invalid_request',
      'dateFrom and dateTo must be valid YYYY-MM-DD values with dateFrom before dateTo',
    )
  }
  return { dateFrom, dateTo }
}

function isUtcDay(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY_PATTERN.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function validateOptionalIds(value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  return validateIds(value)
}

function validateIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_BATCH_SIZE) {
    throw new HandlerError(
      'local-media:invalid_request',
      `fileIds must be a non-empty array with at most ${MAX_BATCH_SIZE} items`,
    )
  }
  return value.map((id, index) => {
    if (typeof id !== 'string' || id.trim() === '') {
      throw new HandlerError('local-media:invalid_request', `fileIds[${index}] must be a non-empty string`)
    }
    return id
  })
}

function isLocalMediaStatus(value: unknown): value is LocalMediaListOptions['status'] {
  return typeof value === 'string' && (LOCAL_MEDIA_STATUSES as readonly string[]).includes(value)
}

function isLocalMediaType(value: unknown): value is LocalMediaListOptions['type'] {
  return typeof value === 'string' && (LOCAL_MEDIA_TYPES as readonly string[]).includes(value)
}
