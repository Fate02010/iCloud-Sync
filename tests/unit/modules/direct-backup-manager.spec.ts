import { describe, expect, test, vi } from 'vitest'
import {
  DirectBackupManager,
  DirectBackupManagerError,
} from '@electron/modules/download/direct-backup-manager'

function createAgent() {
  const run = {
    stop: vi.fn(),
    onExit: vi.fn(),
  }
  return { start: vi.fn(async () => run), run }
}

function createRun() {
  let exitListener: ((exitCode: number | null, signal: NodeJS.Signals | null) => void) | undefined
  return {
    stop: vi.fn(),
    onExit: vi.fn((listener: (exitCode: number | null, signal: NodeJS.Signals | null) => void) => {
      exitListener = listener
    }),
    emitExit: (exitCode: number | null) => exitListener?.(exitCode, null),
  }
}

function createSystem(overrides: Partial<{
  volumeId: string
  free: number
}> = {}) {
  return {
    assertWritable: vi.fn(),
    getDiskSpace: vi.fn(async () => ({
      total: 100 * 1024 ** 3,
      free: overrides.free ?? 20 * 1024 ** 3,
      used: 80 * 1024 ** 3,
    })),
    getVolumeIdentity: vi.fn(async () => overrides.volumeId ?? 'volume-a'),
  }
}

describe('DirectBackupManager', () => {
  test('starts a macOS whole-library backup only after target preflight', async () => {
    const agent = createAgent()
    const system = createSystem()
    const manager = new DirectBackupManager({
      platform: 'darwin',
      agent,
      systemService: system,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    })

    await manager.start({
      accountId: 'account-1',
      appleId: 'person@example.com',
      executablePath: 'icloudpd',
      targetDir: '/Volumes/Photo Backup/iCloud',
    })

    expect(system.assertWritable).toHaveBeenCalledWith('/Volumes/Photo Backup/iCloud')
    expect(agent.start).toHaveBeenCalledWith(expect.objectContaining({
      appleId: 'person@example.com',
      targetDir: '/Volumes/Photo Backup/iCloud',
      executablePath: 'icloudpd',
    }))
    await expect(manager.status('account-1')).resolves.toMatchObject({
      state: 'running',
      volumeIdentity: 'volume-a',
    })
  })

  test('stops and waits rather than writing after the external volume changes', async () => {
    const agent = createAgent()
    const system = createSystem()
    const manager = new DirectBackupManager({
      platform: 'darwin',
      agent,
      systemService: system,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    })
    await manager.start({
      accountId: 'account-1',
      appleId: 'person@example.com',
      executablePath: 'icloudpd',
      targetDir: '/Volumes/Photo Backup/iCloud',
    })
    system.getVolumeIdentity.mockResolvedValue('volume-b')

    await expect(manager.status('account-1')).resolves.toMatchObject({
      state: 'waiting_for_volume',
      volumeIdentity: 'volume-a',
    })
    expect(agent.run.stop).toHaveBeenCalledOnce()
  })

  test('stops and waits rather than consuming the target reserve space', async () => {
    const agent = createAgent()
    const system = createSystem()
    const manager = new DirectBackupManager({
      platform: 'darwin',
      agent,
      systemService: system,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    })
    await manager.start({
      accountId: 'account-1',
      appleId: 'person@example.com',
      executablePath: 'icloudpd',
      targetDir: '/Volumes/Photo Backup/iCloud',
    })
    system.getDiskSpace.mockResolvedValueOnce({
      total: 100 * 1024 ** 3,
      free: 4 * 1024 ** 3,
      used: 96 * 1024 ** 3,
    })

    await expect(manager.status('account-1')).resolves.toMatchObject({
      state: 'waiting_for_space',
    })
    expect(agent.run.stop).toHaveBeenCalledOnce()
  })

  test('restarts the same backup only after its original volume returns', async () => {
    const agent = createAgent()
    const system = createSystem()
    const manager = new DirectBackupManager({
      platform: 'darwin',
      agent,
      systemService: system,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    })
    await manager.start({
      accountId: 'account-1',
      appleId: 'person@example.com',
      executablePath: 'icloudpd',
      targetDir: '/Volumes/Photo Backup/iCloud',
    })
    system.getVolumeIdentity.mockResolvedValueOnce('volume-b')
    await manager.status('account-1')
    system.getVolumeIdentity.mockResolvedValueOnce('volume-a')

    await expect(manager.status('account-1')).resolves.toMatchObject({ state: 'running' })
    expect(agent.start).toHaveBeenCalledTimes(2)
  })

  test('keeps checking the target in the main process after the settings view is gone', async () => {
    const agent = createAgent()
    const system = createSystem()
    let scheduledCheck: (() => void) | undefined
    const manager = new DirectBackupManager({
      platform: 'darwin',
      agent,
      systemService: system,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      monitorIntervalMs: 1,
      schedule: (check) => {
        scheduledCheck = check
        return 'timer-1'
      },
      cancelSchedule: vi.fn(),
    })
    await manager.start({
      accountId: 'account-1',
      appleId: 'person@example.com',
      executablePath: 'icloudpd',
      targetDir: '/Volumes/Photo Backup/iCloud',
    })
    system.getVolumeIdentity.mockResolvedValue('volume-b')

    expect(scheduledCheck).toBeTypeOf('function')
    scheduledCheck!()
    await new Promise(resolve => setImmediate(resolve))

    await expect(manager.status('account-1')).resolves.toMatchObject({
      state: 'waiting_for_volume',
    })
  })

  test('stopping while waiting removes the backup so it cannot resume later', async () => {
    const agent = createAgent()
    const system = createSystem()
    const manager = new DirectBackupManager({
      platform: 'darwin',
      agent,
      systemService: system,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    })
    await manager.start({
      accountId: 'account-1',
      appleId: 'person@example.com',
      executablePath: 'icloudpd',
      targetDir: '/Volumes/Photo Backup/iCloud',
    })
    system.getVolumeIdentity.mockResolvedValueOnce('volume-b')
    await manager.status('account-1')

    manager.stop('account-1')
    await expect(manager.status('account-1')).resolves.toEqual({ state: 'idle' })
  })

  test('ignores a late exit event from the stopped process after resuming', async () => {
    const firstRun = createRun()
    const secondRun = createRun()
    const agent = { start: vi.fn()
      .mockResolvedValueOnce(firstRun)
      .mockResolvedValueOnce(secondRun) }
    const system = createSystem()
    const manager = new DirectBackupManager({
      platform: 'darwin',
      agent,
      systemService: system,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    })
    await manager.start({
      accountId: 'account-1',
      appleId: 'person@example.com',
      executablePath: 'icloudpd',
      targetDir: '/Volumes/Photo Backup/iCloud',
    })
    system.getVolumeIdentity.mockResolvedValueOnce('volume-b')
    await manager.status('account-1')
    system.getVolumeIdentity.mockResolvedValueOnce('volume-a')
    await manager.status('account-1')

    firstRun.emitExit(0)

    await expect(manager.status('account-1')).resolves.toMatchObject({ state: 'running' })
  })

  test('stops every active backup before the application exits', async () => {
    const agent = createAgent()
    const manager = new DirectBackupManager({
      platform: 'darwin',
      agent,
      systemService: createSystem(),
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    })
    await manager.start({
      accountId: 'account-1',
      appleId: 'person@example.com',
      executablePath: 'icloudpd',
      targetDir: '/Volumes/Photo Backup/iCloud',
    })

    manager.stopAll()

    expect(agent.run.stop).toHaveBeenCalledOnce()
    await expect(manager.status('account-1')).resolves.toEqual({ state: 'idle' })
  })

  test('does not offer the macOS direct-backup worker on another platform', async () => {
    const manager = new DirectBackupManager({
      platform: 'win32',
      agent: createAgent(),
      systemService: createSystem(),
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    })

    await expect(manager.start({
      accountId: 'account-1',
      appleId: 'person@example.com',
      executablePath: 'icloudpd',
      targetDir: 'C:/backup',
    })).rejects.toBeInstanceOf(DirectBackupManagerError)
  })
})
