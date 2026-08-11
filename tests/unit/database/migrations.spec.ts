import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  runMigrations,
  getSchemaVersion,
  loadMigrations,
  type Migration,
} from '@electron/database/migrations/run-migrations'

describe('database migrations', () => {
  let tmpDir: string
  let db: Database.Database

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'icloud-sync-mig-'))
    db = new Database(join(tmpDir, 'test.db'))
    db.pragma('foreign_keys = ON')
  })

  afterEach(() => {
    db.close()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  test('first migration creates all expected tables', () => {
    runMigrations(db)

    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as Array<{ name: string }>
    const tableNames = rows.map(r => r.name)

    expect(tableNames).toContain('accounts')
    expect(tableNames).toContain('account_settings')
    expect(tableNames).toContain('photo_index')
    expect(tableNames).toContain('albums')
    expect(tableNames).toContain('download_tasks')
    expect(tableNames).toContain('download_items')
    expect(tableNames).toContain('global_settings')
  })

  test('first migration creates expected indexes', () => {
    runMigrations(db)

    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%' ORDER BY name")
      .all() as Array<{ name: string }>
    const indexNames = new Set(rows.map(r => r.name))

    expect(indexNames.has('idx_photo_index_account_taken')).toBe(true)
    expect(indexNames.has('idx_photo_index_account_downloaded')).toBe(true)
    expect(indexNames.has('idx_photo_index_account_local_status')).toBe(true)
    expect(indexNames.has('idx_photo_index_account_album')).toBe(true)
    expect(indexNames.has('idx_download_tasks_account_status')).toBe(true)
    expect(indexNames.has('idx_download_items_task_status')).toBe(true)
  })

  test('running migrations twice is idempotent', () => {
    runMigrations(db)
    expect(() => runMigrations(db)).not.toThrow()
  })

  test('schema_version is recorded as 8 after bundled migrations', () => {
    expect(getSchemaVersion(db)).toBe(0)
    runMigrations(db)
    expect(getSchemaVersion(db)).toBe(8)
  })

  test('multi-theme migration preserves rows and expands the theme constraint', () => {
    const migrations = loadMigrations()
    runMigrations(db, migrations.filter(migration => migration.version <= 7))
    db.prepare("INSERT INTO accounts (id, apple_id) VALUES ('acc-1', 'a@icloud.com')").run()
    const insert = db.prepare(`
      INSERT INTO account_settings
        (id, account_id, download_dir, directory_structure, theme)
      VALUES (?, ?, ?, ?, ?)
    `)
    insert.run('acc-1', 'acc-1', '/photos', 'year-month', 'dark')

    runMigrations(db, migrations)
    expect(getSchemaVersion(db)).toBe(8)

    expect(
      db.prepare("SELECT theme FROM account_settings WHERE account_id = 'acc-1'").get(),
    ).toEqual({ theme: 'dark' })

    db.prepare("INSERT INTO accounts (id, apple_id) VALUES ('acc-2', 'b@icloud.com')").run()
    insert.run('acc-2', 'acc-2', '/other', 'flat', 'aurora')
    expect(
      db.prepare("SELECT theme FROM account_settings WHERE account_id = 'acc-2'").get(),
    ).toEqual({ theme: 'aurora' })

    db.prepare("INSERT INTO accounts (id, apple_id) VALUES ('acc-3', 'c@icloud.com')").run()
    expect(() =>
      insert.run('acc-3', 'acc-3', '/invalid', 'flat', 'blue'),
    ).toThrow()
  })

  test('catalog migration adds scan persistence, memberships, and keyset support', () => {
    runMigrations(db)

    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string }>
    const photoColumns = db.prepare('PRAGMA table_info(photo_index)').all() as Array<{ name: string }>

    expect(tables.map(table => table.name)).toEqual(expect.arrayContaining(['catalog_scans', 'photo_album_memberships']))
    expect(indexes.map(index => index.name)).toEqual(expect.arrayContaining([
      'idx_catalog_scans_account_scope_status',
      'idx_photo_album_memberships_account_album',
      'idx_photo_index_account_deleted_taken_remote',
    ]))
    expect(photoColumns.map(column => column.name)).toContain('last_seen_full_scan_id')
  })

  test('settings migration persists download directory structure', () => {
    runMigrations(db)
    const columns = db.prepare('PRAGMA table_info(account_settings)').all() as Array<{ name: string }>

    expect(columns.map(column => column.name)).toContain('directory_structure')
  })

  test('download tasks snapshot the selected directory structure', () => {
    runMigrations(db)
    const columns = db.prepare('PRAGMA table_info(download_tasks)').all() as Array<{ name: string }>

    expect(columns.map(column => column.name)).toContain('directory_structure')
  })

  test('photo_index has unique constraint on (account_id, remote_id)', () => {
    runMigrations(db)
    db.prepare(
      `INSERT INTO accounts (id, apple_id, display_name) VALUES ('acc-1', 'a@icloud.com', 'A')`,
    ).run()

    const insert = db.prepare(
      `INSERT INTO photo_index (id, account_id, remote_id, filename, file_type, mime_type)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    insert.run('p-1', 'acc-1', 'remote-1', 'a.jpg', 'photo', 'image/jpeg')
    // Inserting the same (account_id, remote_id) again must throw
    expect(() =>
      insert.run('p-2', 'acc-1', 'remote-1', 'a2.jpg', 'photo', 'image/jpeg'),
    ).toThrow()
  })

  test('migration failure rolls back transaction leaving database unchanged', () => {
    runMigrations(db)
    const versionBefore = getSchemaVersion(db)

    const failingMigrations: Migration[] = [
      {
        version: 9,
        description: 'failing migration for rollback test',
        up: `
          CREATE TABLE migration_rollback_probe (id TEXT PRIMARY KEY);
          INSERT INTO accounts (id, apple_id) VALUES (NULL, NULL);
        `,
      },
    ]

    expect(() => runMigrations(db, failingMigrations)).toThrow()

    // The probe table must not exist (DDL was rolled back)
    const probe = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='migration_rollback_probe'")
      .get() as { name: string } | undefined
    expect(probe).toBeUndefined()

    // schema_version must remain unchanged
    expect(getSchemaVersion(db)).toBe(versionBefore)
  })

  test('only migrations with version greater than current are applied', () => {
    runMigrations(db)
    const appliedBefore = getSchemaVersion(db)

    const customMigrations: Migration[] = [
      {
        version: 1,
        description: 'already applied initial schema',
        up: `CREATE TABLE IF NOT EXISTS already_applied_probe (id TEXT PRIMARY KEY);`,
      },
    ]
    runMigrations(db, customMigrations)

    // Version 1 was already applied, so schema_version must not change
    expect(getSchemaVersion(db)).toBe(appliedBefore)

    // The probe table from the skipped migration must not be created
    const probe = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='already_applied_probe'")
      .get() as { name: string } | undefined
    expect(probe).toBeUndefined()
  })
})
