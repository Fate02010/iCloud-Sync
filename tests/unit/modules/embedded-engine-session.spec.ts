import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { EmbeddedEngineSessionStore } from '@electron/modules/engine/embedded-engine-session'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

function createSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(`encrypted:${value}`),
    decryptString: (value: Buffer) => value.toString().replace(/^encrypted:/, ''),
  }
}

function createSecretStore() {
  const values = new Map<string, string>()
  return {
    get: (key: string) => values.get(key) ?? null,
    set: (key: string, value: string) => values.set(key, value),
    delete: (key: string) => values.delete(key),
    values,
  }
}

describe('EmbeddedEngineSessionStore', () => {
  test('restores an encrypted session archive into a new private runtime directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'icloud-engine-session-'))
    directories.push(root)
    const secrets = createSecretStore()
    const store = new EmbeddedEngineSessionStore(createSafeStorage(), secrets, root)
    const source = join(root, 'source')
    await mkdir(source, { recursive: true, mode: 0o700 })
    await writeFile(join(source, 'account.session'), '{"session_token":"secret"}', { mode: 0o600 })
    await writeFile(join(source, 'account'), 'cookie-data', { mode: 0o600 })
    await writeFile(join(source, 'session-profile.json'), '{"appleId":"user@example.com","domain":"cn"}', { mode: 0o600 })

    await store.archive(source)
    const stored = [...secrets.values.values()].join('')
    expect(stored).not.toContain('session_token')
    expect(stored).not.toContain('cookie-data')

    const restored = await store.createRuntimeDirectory()
    directories.push(restored)
    await expect(readFile(join(restored, 'account.session'), 'utf8')).resolves.toContain('session_token')
    await expect(readFile(join(restored, 'account'), 'utf8')).resolves.toBe('cookie-data')
    await expect(readFile(join(restored, 'session-profile.json'), 'utf8')).resolves.toContain('user@example.com')
  })

  test('clearing the archive prevents a later engine launch from restoring the session', async () => {
    const root = await mkdtemp(join(tmpdir(), 'icloud-engine-session-'))
    directories.push(root)
    const secrets = createSecretStore()
    const store = new EmbeddedEngineSessionStore(createSafeStorage(), secrets, root)
    const source = join(root, 'source')
    await mkdir(source, { recursive: true, mode: 0o700 })
    await writeFile(join(source, 'session-profile.json'), '{"appleId":"user@example.com","domain":"com"}', { mode: 0o600 })

    await store.archive(source)
    await store.clear()
    const restored = await store.createRuntimeDirectory()
    directories.push(restored)

    await expect(readFile(join(restored, 'session-profile.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
