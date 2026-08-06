import { describe, expect, test, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { AccountInfo } from '@shared/ipc-types'
import { IPC_CHANNELS } from '@shared/constants'
import { registerLocalMediaHandlers } from '@electron/ipc/handlers/local-media-handlers'
import type { HandlerDeps, LocalMediaApi, RawHandler, RegisterFn } from '@electron/ipc/register-handlers'

const account: AccountInfo = {
  id: 'account-a',
  appleId: 'user@example.com',
  displayName: 'User',
  status: 'online',
  isActive: true,
}

function makeLocalMedia(): LocalMediaApi {
  return {
    list: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })),
    summary: vi.fn(async () => ({ availableItems: 0, missingItems: 0, availableBytes: 0, lastCheckedAt: null })),
    scan: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
    redownload: vi.fn(async () => ({ taskId: 'task-1' })),
    clearRecords: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
    trash: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
    deleteBoth: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
    showInFolder: vi.fn(async () => undefined),
    capabilities: vi.fn(async () => ({ canDeleteCloud: false, reason: 'disabled' })),
  }
}

function makeDeps(localMedia: LocalMediaApi): HandlerDeps {
  return {
    auth: { login: vi.fn(), verify2FA: vi.fn(), logout: vi.fn() },
    accountManager: {
      getCurrentAccount: vi.fn(() => account),
      clearCurrentAccount: vi.fn(), listAccounts: vi.fn(), addAccount: vi.fn(), verify2FA: vi.fn(),
      addAuthorizedAccount: vi.fn(), switchAccount: vi.fn(), removeAccount: vi.fn(),
    },
    photoService: {} as HandlerDeps['photoService'],
    downloadEngine: {} as HandlerDeps['downloadEngine'],
    directBackup: {} as HandlerDeps['directBackup'],
    syncManager: {},
    deleteManager: {} as HandlerDeps['deleteManager'],
    localMedia,
    systemService: {} as HandlerDeps['systemService'],
    settingsRepo: {} as HandlerDeps['settingsRepo'],
    downloadHistoryRepo: {} as HandlerDeps['downloadHistoryRepo'],
    albumRepo: {} as HandlerDeps['albumRepo'],
    provider: {} as HandlerDeps['provider'],
    previewCache: {} as HandlerDeps['previewCache'],
    globalSettings: {} as HandlerDeps['globalSettings'],
    applyNetworkMode: vi.fn(async () => undefined),
    sendEvent: vi.fn(),
  }
}

function registerMap(deps: HandlerDeps): Map<string, RawHandler> {
  const handlers = new Map<string, RawHandler>()
  const register: RegisterFn = (channel, handler) => handlers.set(channel, handler)
  registerLocalMediaHandlers(deps, register)
  return handlers
}

const event = {} as IpcMainInvokeEvent

describe('local media IPC handlers', () => {
  test('delete-both rejects non-exact confirmation before manager call', async () => {
    const localMedia = makeLocalMedia()
    const handler = registerMap(makeDeps(localMedia)).get(IPC_CHANNELS.LOCAL_MEDIA_DELETE_BOTH)!
    await expect(handler(event, ['p-1'], 'DELETE ')).rejects.toMatchObject({ code: 'local-media:confirmation_invalid' })
    expect(localMedia.deleteBoth).not.toHaveBeenCalled()
  })

  test('list normalizes filters and always uses current account', async () => {
    const localMedia = makeLocalMedia()
    const handler = registerMap(makeDeps(localMedia)).get(IPC_CHANNELS.LOCAL_MEDIA_LIST)!
    await handler(event, { page: 2, pageSize: 30, type: 'video', dateFrom: '2025-01-01', dateTo: '2026-01-01' })
    expect(localMedia.list).toHaveBeenCalledWith('account-a', {
      page: 2, pageSize: 30, status: 'all', type: 'video', dateFrom: '2025-01-01', dateTo: '2026-01-01',
    })
  })

  test('rejects empty IDs and invalid filters', async () => {
    const localMedia = makeLocalMedia()
    const handlers = registerMap(makeDeps(localMedia))
    await expect(handlers.get(IPC_CHANNELS.LOCAL_MEDIA_TRASH)!(event, [])).rejects.toMatchObject({ code: 'local-media:invalid_request' })
    await expect(handlers.get(IPC_CHANNELS.LOCAL_MEDIA_LIST)!(event, { page: 0, pageSize: 20 })).rejects.toMatchObject({ code: 'local-media:invalid_request' })
    await expect(handlers.get(IPC_CHANNELS.LOCAL_MEDIA_LIST)!(event, { page: 1, pageSize: 20, status: 'bad' })).rejects.toMatchObject({ code: 'local-media:invalid_request' })
    await expect(handlers.get(IPC_CHANNELS.LOCAL_MEDIA_LIST)!(event, { page: 1, pageSize: 20, dateFrom: '2025-01-01' })).rejects.toMatchObject({ code: 'local-media:invalid_request' })
    await expect(handlers.get(IPC_CHANNELS.LOCAL_MEDIA_LIST)!(event, { page: 1, pageSize: 20, dateFrom: '2025-02-01', dateTo: '2025-01-01' })).rejects.toMatchObject({ code: 'local-media:invalid_request' })
  })
})
