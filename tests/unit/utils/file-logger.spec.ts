import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { FileLogger } from '@electron/utils/file-logger'
import { hashLogIdentifier } from '@electron/utils/logger'

const tempDirs: string[] = []

async function createLogDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'icloud-sync-logs-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(async (dir) => {
    await import('node:fs/promises').then(({ rm }) => rm(dir, { recursive: true, force: true }))
  }))
})

describe('FileLogger', () => {
  test('writes safe info records to the current daily file', async () => {
    const logDir = await createLogDir()
    const logger = new FileLogger({
      logDir,
      now: () => new Date('2026-07-31T10:15:30.123Z'),
    })

    logger.info('login started', {
      module: 'auth',
      operation: 'login',
      accountId: 'account-1',
      password: 'must-not-appear',
      cookie: 'must-not-appear',
    })
    await logger.flush()

    const content = await readFile(join(logDir, 'app-2026-07-31.log'), 'utf8')
    const record = JSON.parse(content) as Record<string, unknown>
    expect(record).toMatchObject({
      timestamp: '2026-07-31T10:15:30.123Z',
      level: 'info',
      message: 'login started',
      context: {
        module: 'auth',
        operation: 'login',
        accountId: 'account-1',
        password: '[REDACTED]',
        cookie: '[REDACTED]',
      },
    })
    expect(content).not.toContain('must-not-appear')
  })

  test('persists an account hash while keeping the original identifier out of context', async () => {
    const logDir = await createLogDir()
    const accountId = 'account-secret'
    const logger = new FileLogger({
      logDir,
      now: () => new Date('2026-07-31T10:15:30.123Z'),
    })

    logger.info('catalog page completed', {
      accountHash: hashLogIdentifier(accountId),
      operation: 'catalog-page',
      itemCount: 20,
    })
    await logger.flush()

    const content = await readFile(join(logDir, 'app-2026-07-31.log'), 'utf8')
    expect(content).toContain(hashLogIdentifier(accountId))
    expect(content).not.toContain(accountId)
  })

  test('does not persist debug records unless diagnostics are enabled', async () => {
    const logDir = await createLogDir()
    const logger = new FileLogger({
      logDir,
      now: () => new Date('2026-07-31T10:15:30.123Z'),
    })

    logger.debug('request body', { token: 'must-not-appear' })
    await logger.flush()

    await expect(readFile(join(logDir, 'app-2026-07-31.log'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test('redacts raw string and Error contexts that may contain provider secrets', async () => {
    const logDir = await createLogDir()
    const logger = new FileLogger({
      logDir,
      now: () => new Date('2026-07-31T10:15:30.123Z'),
    })

    logger.warn('provider request failed', 'server said token=must-not-appear')
    logger.error('provider request failed', new Error('cookie=must-not-appear'))
    await logger.flush()

    const content = await readFile(join(logDir, 'app-2026-07-31.log'), 'utf8')
    expect(content).not.toContain('must-not-appear')
    expect(content).toContain('[REDACTED]')
  })

  test('removes daily logs older than the most recent fifteen calendar days only', async () => {
    const logDir = await createLogDir()
    await writeFile(join(logDir, 'app-2026-07-16.log'), 'old')
    await writeFile(join(logDir, 'app-2026-07-17.log'), 'keep')
    await writeFile(join(logDir, 'support-note.txt'), 'keep')
    const logger = new FileLogger({
      logDir,
      now: () => new Date('2026-07-31T10:15:30.123Z'),
    })

    logger.info('cleanup trigger')
    await logger.flush()

    await expect(readFile(join(logDir, 'app-2026-07-16.log'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(join(logDir, 'app-2026-07-17.log'), 'utf8')).resolves.toBe('keep')
    await expect(readFile(join(logDir, 'support-note.txt'), 'utf8')).resolves.toBe('keep')
  })
})
