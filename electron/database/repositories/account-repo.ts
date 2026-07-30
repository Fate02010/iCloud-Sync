import type Database from 'better-sqlite3'

export interface AccountRow {
  id: string
  appleId: string
  displayName: string | null
  avatarUrl: string | null
  status: number
  createdAt: string
  updatedAt: string
}

export interface AccountInsert {
  id: string
  appleId: string
  displayName?: string | null
  avatarUrl?: string | null
  status?: number
}

interface AccountDBRow {
  id: string
  apple_id: string
  display_name: string | null
  avatar_url: string | null
  status: number
  created_at: string
  updated_at: string
}

function mapAccount(row: AccountDBRow): AccountRow {
  return {
    id: row.id,
    appleId: row.apple_id,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export class AccountRepository {
  constructor(private readonly db: Database.Database) {}

  insert(account: AccountInsert): void {
    this.db
      .prepare(
        `INSERT INTO accounts (id, apple_id, display_name, avatar_url, status)
         VALUES (@id, @apple_id, @display_name, @avatar_url, @status)`,
      )
      .run({
        id: account.id,
        apple_id: account.appleId,
        display_name: account.displayName ?? null,
        avatar_url: account.avatarUrl ?? null,
        status: account.status ?? 1,
      })
  }

  findById(id: string): AccountRow | undefined {
    const row = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as
      | AccountDBRow
      | undefined
    return row ? mapAccount(row) : undefined
  }

  findByAppleId(appleId: string): AccountRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM accounts WHERE apple_id = ?')
      .get(appleId) as AccountDBRow | undefined
    return row ? mapAccount(row) : undefined
  }

  list(): AccountRow[] {
    const rows = this.db.prepare('SELECT * FROM accounts ORDER BY created_at').all() as AccountDBRow[]
    return rows.map(mapAccount)
  }

  updateStatus(id: string, status: number): void {
    this.db
      .prepare(`UPDATE accounts SET status = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(status, id)
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM accounts WHERE id = ?').run(id)
  }
}
