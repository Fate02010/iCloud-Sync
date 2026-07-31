import type Database from 'better-sqlite3'

/** Stores already-encrypted credential blobs; plaintext must never reach this repository. */
export class EncryptedSecretRepository {
  constructor(private readonly db: Database.Database) {}

  get(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM encrypted_secrets WHERE key = ?')
      .get(key) as { value: string } | undefined
    return row?.value ?? null
  }

  set(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO encrypted_secrets (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
      )
      .run(key, value)
  }

  delete(key: string): void {
    this.db.prepare('DELETE FROM encrypted_secrets WHERE key = ?').run(key)
  }
}
