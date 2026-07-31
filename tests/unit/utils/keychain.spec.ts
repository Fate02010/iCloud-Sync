import { describe, expect, test } from 'vitest'
import Database from 'better-sqlite3'
import { runMigrations } from '@electron/database/migrations/run-migrations'
import { EncryptedSecretRepository } from '@electron/database/repositories/encrypted-secret-repo'
import { SafeStorageKeychain } from '@electron/utils/keychain'

const safeStorage = {
  encryptString: (value: string) => Buffer.from(`encrypted:${value}`),
  decryptString: (value: Buffer) => value.toString().replace(/^encrypted:/, ''),
  isEncryptionAvailable: () => true,
}

describe('SafeStorageKeychain', () => {
  test('persists only encrypted session data across keychain instances', () => {
    const db = new Database(':memory:')
    runMigrations(db)
    const secrets = new EncryptedSecretRepository(db)

    const first = new SafeStorageKeychain(safeStorage, secrets)
    first.saveToken('user@icloud.com', 'session-cookie-value')

    const stored = db.prepare('SELECT value FROM encrypted_secrets').get() as { value: string }
    expect(stored.value).not.toContain('session-cookie-value')

    const restarted = new SafeStorageKeychain(safeStorage, secrets)
    expect(restarted.loadToken('user@icloud.com')).toBe('session-cookie-value')

    restarted.deleteToken('user@icloud.com')
    expect(first.loadToken('user@icloud.com')).toBeNull()
  })
})
