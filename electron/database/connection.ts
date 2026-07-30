import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

let current: Database.Database | null = null

export function openDatabase(dbPath: string): Database.Database {
  if (current) {
    throw new Error('Database already open. Call closeDatabase() first.')
  }
  mkdirSync(dirname(dbPath), { recursive: true })
  current = new Database(dbPath)
  current.pragma('journal_mode = WAL')
  current.pragma('foreign_keys = ON')
  return current
}

export function getDatabase(): Database.Database {
  if (!current) {
    throw new Error('Database not initialized. Call openDatabase() first.')
  }
  return current
}

export function closeDatabase(): void {
  if (current) {
    current.close()
    current = null
  }
}

export type { Database } from 'better-sqlite3'
