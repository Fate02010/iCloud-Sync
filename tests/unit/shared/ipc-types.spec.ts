import { expect, test } from 'vitest'
import { IPC_CHANNELS, MAIN_TO_RENDERER_CHANNELS } from '@shared/constants'
import type {
  MainToRendererEvents,
  AccountInfo,
  SwitchResult,
  AccountSettings,
} from '@shared/ipc-types'

test('IPC channels have no duplicates', () => {
  expect(new Set(Object.values(IPC_CHANNELS)).size).toBe(Object.values(IPC_CHANNELS).length)
})

test('IPC channels cover all renderer-to-main invoke methods', () => {
  const channels = Object.values(IPC_CHANNELS)
  // Auth channels
  expect(channels).toContain('auth:login')
  expect(channels).toContain('auth:verify-2fa')
  expect(channels).toContain('auth:restore-session')
  expect(channels).toContain('auth:logout')
  // Account channels
  expect(channels).toContain('account:list')
  expect(channels).toContain('account:switch')
  expect(channels).toContain('account:remove')
  // Photo channels
  expect(channels).toContain('photo:list')
  expect(channels).toContain('photo:summary')
  expect(channels).toContain('photo:albums')
  expect(channels).toContain('photo:thumbnail')
  expect(channels).toContain('photo:detail')
  // Download channels
  expect(channels).toContain('download:start')
  expect(channels).toContain('download:pause')
  expect(channels).toContain('download:resume')
  expect(channels).toContain('download:cancel')
  expect(channels).toContain('download:retry-failed')
  // Direct backup channels
  expect(channels).toContain('direct-backup:start')
  expect(channels).toContain('direct-backup:stop')
  expect(channels).toContain('direct-backup:status')
  // Sync channels
  expect(channels).toContain('sync:start')
  expect(channels).toContain('sync:confirm')
  // Delete channels
  expect(channels).toContain('delete:execute')
  // System channels
  expect(channels).toContain('system:select-directory')
  expect(channels).toContain('system:get-disk-space')
  expect(channels).toContain('system:get-storage-info')
  // Settings channels
  expect(channels).toContain('settings:get')
  expect(channels).toContain('settings:update')
  // History channels
  expect(channels).toContain('history:list')
  expect(channels).toContain('history:detail')
})

test('main-to-renderer event channels are defined', () => {
  const channels = Object.values(IPC_CHANNELS)
  expect(channels).toContain('auth:status-changed')
  expect(channels).toContain('account:switched')
  expect(channels).toContain('photo:catalog-progress')
  expect(channels).toContain('download:progress')
  expect(channels).toContain('download:complete')
  expect(channels).toContain('download:error')
  expect(channels).toContain('sync:preview')
  expect(channels).toContain('sync:progress')
  expect(channels).toContain('sync:complete')
  expect(channels).toContain('delete:progress')
  expect(channels).toContain('delete:result')
})

test('AccountInfo has isActive and removed status', () => {
  const account: AccountInfo = {
    id: '1',
    appleId: 'test@icloud.com',
    displayName: 'Test',
    status: 'removed',
    isActive: false,
  }
  expect(account.status).toBe('removed')
  expect(account.isActive).toBe(false)
})

test('SwitchResult uses status union not boolean success', () => {
  const result: SwitchResult = {
    status: 'switched',
    account: undefined,
  }
  expect(result.status).toBe('switched')
})

test('AccountSettings uses system theme not auto', () => {
  const settings: AccountSettings = {
    downloadDir: '/tmp',
    directoryStructure: 'year-month',
    concurrency: 3,
    autoRetry: true,
    maxRetryAttempts: 3,
    resumeDownloads: true,
    rememberLogin: false,
    tlsValidation: true,
    diskSpaceWarning: 10,
    language: 'zh-CN',
    theme: 'system',
  }
  expect(settings.theme).toBe('system')
})

test('MainToRendererEvents keys match event channels', () => {
  // MAIN_TO_RENDERER_CHANNELS must include all event channels
  expect(MAIN_TO_RENDERER_CHANNELS).toContain('auth:status-changed')
  expect(MAIN_TO_RENDERER_CHANNELS).toContain('download:progress')
  expect(MAIN_TO_RENDERER_CHANNELS).toContain('sync:complete')
  // Compile-time check: MainToRendererEvents has these keys
  type EventKeys = keyof MainToRendererEvents
  const _typeCheck: EventKeys[] = [
    'auth:status-changed',
    'account:switched',
    'photo:catalog-progress',
    'download:progress',
    'download:complete',
    'download:error',
    'sync:preview',
    'sync:progress',
    'sync:complete',
    'delete:progress',
    'delete:result',
    'local-media:progress',
    'local-media:complete',
  ]
  expect(_typeCheck).toHaveLength(13)
})
