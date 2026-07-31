import { describe, expect, test } from 'vitest'
import {
  DirectBackupAgentError,
  IcloudPdBackupAgent,
  type ChildProcessPort,
  buildIcloudPdArguments,
} from '@electron/modules/download/direct-backup-agent'

describe('buildIcloudPdArguments', () => {
  test('builds a credential-free copy-only watch command', () => {
    expect(buildIcloudPdArguments({
      appleId: 'person@example.com',
      targetDir: '/Volumes/Photo Backup/iCloud',
      intervalSeconds: 3600,
    })).toEqual([
      '--directory',
      '/Volumes/Photo Backup/iCloud',
      '--username',
      'person@example.com',
      '--watch-with-interval',
      '3600',
      '--no-progress-bar',
    ])
  })

  test.each([
    '--password',
    '--password-provider',
    '--mfa-provider',
    '--auto-delete',
    '--delete-after-download',
    '--keep-icloud-recent-days',
  ])('rejects unsafe upstream argument %s', (unsafeArgument) => {
    expect(() => buildIcloudPdArguments({
      appleId: 'person@example.com',
      targetDir: '/Volumes/Photo Backup/iCloud',
      extraArgs: [unsafeArgument],
    })).toThrow(DirectBackupAgentError)
  })

  test('rejects a non-positive check interval', () => {
    expect(() => buildIcloudPdArguments({
      appleId: 'person@example.com',
      targetDir: '/Volumes/Photo Backup/iCloud',
      intervalSeconds: 0,
    })).toThrow('intervalSeconds must be a positive integer')
  })
})

describe('IcloudPdBackupAgent', () => {
  test('returns a typed failure instead of an unhandled process error when the executable is missing', async () => {
    const missingExecutable = new Error('spawn icloudpd ENOENT')
    const child = {
      kill: () => true,
      once: (event: 'spawn' | 'error' | 'exit', listener: (...args: unknown[]) => void) => {
        if (event === 'error') queueMicrotask(() => listener(missingExecutable))
        return child
      },
    } as unknown as ChildProcessPort
    const agent = new IcloudPdBackupAgent({
      spawnProcess: () => child,
    })

    await expect(agent.start({
      executablePath: 'icloudpd',
      appleId: 'person@example.com',
      targetDir: '/Volumes/Photo Backup/iCloud',
    })).rejects.toMatchObject({ name: 'DirectBackupAgentError' })
  })
})
