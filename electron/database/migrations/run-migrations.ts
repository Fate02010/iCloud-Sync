import type Database from 'better-sqlite3'
// 用 Vite ?raw 导入将 SQL 内联进打包产物，避免运行时 readFileSync 在 dist-electron/ 下找不到 .sql 文件。
import migration001Sql from './001-initial.sql?raw'
import migration002Sql from './002-encrypted-secrets.sql?raw'
import migration003Sql from './003-download-directory-structure.sql?raw'
import migration004Sql from './004-download-task-directory-structure.sql?raw'
import migration005Sql from './005-sync-state.sql?raw'
import migration006Sql from './006-cloud-catalog.sql?raw'
import migration007Sql from './007-local-media-library.sql?raw'
import migration008Sql from './008-multi-theme.sql?raw'
import migration009Sql from './009-idempotent-backup-sync.sql?raw'
import migration010Sql from './010-single-active-catalog-scan.sql?raw'
import migration011Sql from './011-single-active-sync-run.sql?raw'

export interface Migration {
  version: number
  description: string
  up: string
}

const SCHEMA_VERSION_KEY = 'schema_version'

// 内建迁移清单；新增迁移时在此追加，并在 migrations/ 下放置对应 .sql 文件。
const BUILTIN_MIGRATIONS: Migration[] = [
  { version: 1, description: 'initial', up: migration001Sql },
  { version: 2, description: 'encrypted secrets', up: migration002Sql },
  { version: 3, description: 'download directory structure', up: migration003Sql },
  { version: 4, description: 'download task directory structure', up: migration004Sql },
  { version: 5, description: 'sync state', up: migration005Sql },
  { version: 6, description: 'cloud catalog', up: migration006Sql },
  { version: 7, description: 'local media library', up: migration007Sql },
  { version: 8, description: 'multi theme', up: migration008Sql },
  { version: 9, description: 'idempotent backup sync', up: migration009Sql },
  { version: 10, description: 'single active catalog scan', up: migration010Sql },
  { version: 11, description: 'single active sync run', up: migration011Sql },
]

export function loadMigrations(): Migration[] {
  return BUILTIN_MIGRATIONS.map(m => ({ ...m }))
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
