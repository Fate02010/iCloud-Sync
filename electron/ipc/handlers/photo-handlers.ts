/**
 * photo-handlers：照片浏览 IPC 通道（list / albums / thumbnail / detail）。
 *
 * - list 接受分页参数，校验 page/pageSize 为正整数。
 * - 所有通道均要求当前账号存在（requireCurrentAccount），保证 account_id 边界。
 */

import type { RegisterFn, HandlerDeps } from '../register-handlers'
import {
  requireNonEmptyString,
  requirePositiveInt,
  requireCurrentAccount,
  HandlerError,
} from '../register-handlers'
import { IPC_CHANNELS } from '@shared/constants'
import type { PhotoListOptions } from '@shared/ipc-types'

export function registerPhotoHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.PHOTO_LIST, async (_event, options: unknown) => {
    const account = requireCurrentAccount(deps)
    const opts = validatePhotoListOptions(options)
    return await deps.photoService.list(account.id, opts)
  })

  register(IPC_CHANNELS.PHOTO_REFRESH, async () => {
    const account = requireCurrentAccount(deps)
    await deps.photoService.refresh(account.id)
  })

  register(IPC_CHANNELS.PHOTO_SUMMARY, async () => {
    const account = requireCurrentAccount(deps)
    return await deps.photoService.summary(account.id)
  })

  register(IPC_CHANNELS.PHOTO_ALBUMS, async () => {
    const account = requireCurrentAccount(deps)
    return await deps.photoService.albums(account.id)
  })

  register(IPC_CHANNELS.PHOTO_THUMBNAIL, async (_event, photoId: unknown) => {
    const account = requireCurrentAccount(deps)
    const id = requireNonEmptyString(photoId, 'photoId', 'photo:invalid_request')
    return await deps.photoService.thumbnail(account.id, id)
  })

  register(IPC_CHANNELS.PHOTO_DETAIL, async (_event, photoId: unknown) => {
    const account = requireCurrentAccount(deps)
    const id = requireNonEmptyString(photoId, 'photoId', 'photo:invalid_request')
    return await deps.photoService.detail(account.id, id)
  })
}

function validatePhotoListOptions(value: unknown): PhotoListOptions {
  if (!value || typeof value !== 'object') {
    throw new HandlerError('photo:invalid_request', 'options must be an object')
  }
  const obj = value as PhotoListOptions
  requirePositiveInt(obj.page, 'page', 'photo:invalid_request')
  requirePositiveInt(obj.pageSize, 'pageSize', 'photo:invalid_request')
  if (obj.cursor !== undefined && (typeof obj.cursor !== 'string' || obj.cursor.length > 4096)) {
    throw new HandlerError('photo:invalid_request', 'cursor must be a bounded string')
  }
  return obj
}
