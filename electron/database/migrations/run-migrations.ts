import type Database from 'better-sqlite3'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface Migration {
  version: number
  description: string
  up: string
}

const SCHEMA_VERSION_KEY = 'schema_version'

function migrationsDir(): string {
  return dirname(fileURLToPath(import.meta.url))
}

export function loadMigrations(): Migration[] {
  const files = readdirSync(migrationsDir())
    .filter(f => /^\d+-.+\.sql$/.test(f))
    .sort()
  return files.map(file => {
    const match = file.match(/^(\d+)-(.+)\.sql$/)
    if (!match) {
      throw new Error(`Invalid migration filename: ${file}`)
    }
    return {
      version: parseInt(match[1], 10),
      description: match[2].replace(/-/g, ' '),
      up: readFileSync(join(migrationsDir(), file), 'utf-8'),
    }
  })
}

export function getSchemaVersion(db: Database.Database): number {
  const table = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='global_settings'")
    .get() as { name: string } | undefined
  if (!table) {
    return 0
  }
  const row = db
    .prepare('SELECT value FROM global_settings WHERE key = ?')
    .get(SCHEMA_VERSION_KEY) as { value: string } | undefined
  return row ? parseInt(row.value, 10) : 0
}

function setSchemaVersion(db: Database.Database, version: number): void {
  db.prepare(
    `INSERT INTO global_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(SCHEMA_VERSION_KEY, String(version))
}

export function runMigrations(db: Database.Database, migrations?: Migration[]): number {
  const list = migrations ?? loadMigrations()
  const sorted = [...list].sort((a, b) => a.version - b.version)
  const current = getSchemaVersion(db)
  let applied = 0

  for (const migration of sorted) {
    if (migration.version <= current) {
      continue
    }
    const apply = db.transaction(() => {
      db.exec(migration.up)
      setSchemaVersion(db, migration.version)
    })
    apply()
    applied++
  }

  return applied
}
