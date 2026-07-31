import { describe, test, expect, vi } from 'vitest'
import { SettingsService } from '@electron/modules/settings/settings-service'
import type {
  SettingsServiceDeps,
  GlobalSettingsSource,
} from '@electron/modules/settings/settings-service'
import type { AccountSettings } from '@shared/ipc-types'
import type { SettingsRow } from '@electron/database/repositories/settings-repo'

const ACCOUNT_ID = 'acc-1'
const OTHER_ACCOUNT_ID = 'acc-2'

function makeSettingsRow(
  overrides: Partial<SettingsRow> = {},
): SettingsRow {
  return {
    id: ACCOUNT_ID,
    accountId: ACCOUNT_ID,
    downloadDir: '/tmp/default',
    directoryStructure: 'year-month',
    concurrency: 3,
    syncFrequency: 'manual',
    lastSyncAt: null,
    theme: 'system',
    language: 'zh-CN',
    createdAt: '',
    updatedAt: '',
    ...overrides,
  }
}

function makeGlobalSettings(
  entries: Record<string, string> = {},
): GlobalSettingsSource {
  const store = { ...entries }
  return {
    get: vi.fn((key: string) => store[key]),
    set: vi.fn((key: string, value: string) => {
      store[key] = value
    }),
  }
}

interface Mocks {
  service: SettingsService
  settingsRepo: {
    get: ReturnType<typeof vi.fn>
    upsert: ReturnType<typeof vi.fn>
  }
  globalSettings: GlobalSettingsSource
  onGlobalChange: ReturnType<typeof vi.fn>
}

function createMocks(options: {
  settings?: SettingsRow
  globalEntries?: Record<string, string>
} = {}): Mocks {
  const settingsRepo = {
    get: vi.fn(() => options.settings ?? makeSettingsRow()),
    upsert: vi.fn(),
  }
  const globalSettings = makeGlobalSettings(options.globalEntries ?? { theme: 'system', language: 'zh-CN' })
  const onGlobalChange = vi.fn()

  const deps: SettingsServiceDeps = {
    settingsRepo,
    globalSettings,
    onGlobalChange,
  }
  const service = new SettingsService(deps)

  return { service, settingsRepo, globalSettings, onGlobalChange }
}

describe('SettingsService.update validation', () => {
  test('rejects concurrency below 1', () => {
    const mocks = createMocks()
    expect(() => mocks.service.update(ACCOUNT_ID, { concurrency: 0 })).toThrow(/concurrency/i)
    expect(mocks.settingsRepo.upsert).not.toHaveBeenCalled()
  })

  test('rejects concurrency above 5', () => {
    const mocks = createMocks()
    expect(() => mocks.service.update(ACCOUNT_ID, { concurrency: 6 })).toThrow(/concurrency/i)
    expect(mocks.settingsRepo.upsert).not.toHaveBeenCalled()
  })

  test('accepts concurrency within 1-5', () => {
    const mocks = createMocks()
    mocks.service.update(ACCOUNT_ID, { concurrency: 5 })
    expect(mocks.settingsRepo.upsert).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({ concurrency: 5 }),
    )
  })

  test('rejects invalid sync frequency', () => {
    const mocks = createMocks()
    expect(() =>
      mocks.service.update(ACCOUNT_ID, { syncFrequency: 'hourly' as unknown as 'manual' }),
    ).toThrow(/frequency/i)
    expect(mocks.settingsRepo.upsert).not.toHaveBeenCalled()
  })

  test('accepts manual / daily / weekly frequencies', () => {
    const mocks = createMocks()
    for (const freq of ['manual', 'daily', 'weekly'] as const) {
      mocks.settingsRepo.upsert.mockClear()
      mocks.service.update(ACCOUNT_ID, { syncFrequency: freq })
      expect(mocks.settingsRepo.upsert).toHaveBeenCalledWith(
        ACCOUNT_ID,
        expect.objectContaining({ syncFrequency: freq }),
      )
    }
  })
})

describe('SettingsService.update account-scoped download settings', () => {
  test('persists download settings under the given account id', () => {
    const mocks = createMocks()
    mocks.service.update(ACCOUNT_ID, {
      downloadDir: '/photos/acc-1',
      directoryStructure: 'year-month-day',
      concurrency: 4,
      syncFrequency: 'daily',
    })

    expect(mocks.settingsRepo.upsert).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({
        downloadDir: '/photos/acc-1',
        directoryStructure: 'year-month-day',
        concurrency: 4,
        syncFrequency: 'daily',
      }),
    )
  })

  test('does not leak download settings into another account', () => {
    const mocks = createMocks()
    mocks.service.update(ACCOUNT_ID, { downloadDir: '/photos/acc-1' })

    mocks.service.update(OTHER_ACCOUNT_ID, { downloadDir: '/photos/acc-2' })

    expect(mocks.settingsRepo.upsert).toHaveBeenNthCalledWith(
      1,
      ACCOUNT_ID,
      expect.objectContaining({ downloadDir: '/photos/acc-1' }),
    )
    expect(mocks.settingsRepo.upsert).toHaveBeenNthCalledWith(
      2,
      OTHER_ACCOUNT_ID,
      expect.objectContaining({ downloadDir: '/photos/acc-2' }),
    )
  })

  test('preserves existing account settings when patching a single field', () => {
    const mocks = createMocks({
      settings: makeSettingsRow({
        downloadDir: '/keep',
        concurrency: 2,
        syncFrequency: 'weekly',
      }),
    })

    mocks.service.update(ACCOUNT_ID, { concurrency: 5 })

    expect(mocks.settingsRepo.upsert).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({
        downloadDir: '/keep',
        concurrency: 5,
        syncFrequency: 'weekly',
      }),
    )
  })
})

describe('SettingsService.update global theme/language', () => {
  test('writes theme to global settings and applies immediately', () => {
    const mocks = createMocks()
    mocks.service.update(ACCOUNT_ID, { theme: 'dark' })

    expect(mocks.globalSettings.set).toHaveBeenCalledWith('theme', 'dark')
    expect(mocks.onGlobalChange).toHaveBeenCalledWith(
      expect.objectContaining({ theme: 'dark' }),
    )
  })

  test('writes language to global settings and applies immediately', () => {
    const mocks = createMocks()
    mocks.service.update(ACCOUNT_ID, { language: 'en-US' })

    expect(mocks.globalSettings.set).toHaveBeenCalledWith('language', 'en-US')
    expect(mocks.onGlobalChange).toHaveBeenCalledWith(
      expect.objectContaining({ language: 'en-US' }),
    )
  })

  test('does not write theme/language to account-scoped settings repo', () => {
    const mocks = createMocks()
    mocks.service.update(ACCOUNT_ID, { theme: 'dark', language: 'en-US' })

    expect(mocks.settingsRepo.upsert).not.toHaveBeenCalled()
  })
})

describe('SettingsService.get', () => {
  test('merges account-scoped and global settings into AccountSettings', () => {
    const mocks = createMocks({
      settings: makeSettingsRow({
        downloadDir: '/photos',
        directoryStructure: 'flat',
        concurrency: 4,
        syncFrequency: 'daily',
      }),
      globalEntries: { theme: 'dark', language: 'en-US' },
    })

    const settings: AccountSettings = mocks.service.get(ACCOUNT_ID)

    expect(settings.downloadDir).toBe('/photos')
    expect(settings.directoryStructure).toBe('flat')
    expect(settings.concurrency).toBe(4)
    expect(settings.theme).toBe('dark')
    expect(settings.language).toBe('en-US')
  })

  test('returns defaults when no settings row exists', () => {
    const mocks = createMocks()
    mocks.settingsRepo.get.mockReturnValue(undefined)

    const settings = mocks.service.get(ACCOUNT_ID)

    expect(settings.concurrency).toBe(3)
    expect(settings.downloadDir).toBe('')
    expect(settings.theme).toBe('system')
    expect(settings.language).toBe('zh-CN')
  })
})
