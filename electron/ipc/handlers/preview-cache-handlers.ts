import type { HandlerDeps, RegisterFn } from '../register-handlers'
import { HandlerError } from '../register-handlers'
import { IPC_CHANNELS, PREVIEW_CACHE_LIMITS_MB } from '@shared/constants'
import type { PreviewCacheLimitMB } from '@shared/ipc-types'

export function registerPreviewCacheHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.PREVIEW_CACHE_GET_LIMIT, async () => await deps.previewCache.getLimitMB())
  register(IPC_CHANNELS.PREVIEW_CACHE_SET_LIMIT, async (_event, value: unknown) => {
    if (!isPreviewCacheLimit(value)) {
      throw new HandlerError('preview-cache:invalid_limit', 'preview cache limit is not supported')
    }
    await deps.previewCache.setLimitMB(value)
  })
  register(IPC_CHANNELS.PREVIEW_CACHE_CLEAR, async () => await deps.previewCache.clear())
}

function isPreviewCacheLimit(value: unknown): value is PreviewCacheLimitMB {
  return typeof value === 'number' && PREVIEW_CACHE_LIMITS_MB.some((limit) => limit === value)
}
