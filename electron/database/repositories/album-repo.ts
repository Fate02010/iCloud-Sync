import type Database from 'better-sqlite3'

export interface AlbumRow {
  id: string
  accountId: string
  remoteId: string
  name: string
  photoCount: number
  source: 'user' | 'smart'
  createdAt: string
}

export interface AlbumInput {
  id: string
  remoteId: string
  name: string
  photoCount?: number
  source?: 'user' | 'smart'
}

interface AlbumDBRow {
  id: string
  account_id: string
  remote_id: string
  name: string
  photo_count: number
  source: string
  created_at: string
}

function mapAlbum(row: AlbumDBRow): AlbumRow {
  return {
    id: row.id,
    accountId: row.account_id,
    remoteId: row.remote_id,
    name: row.name,
    photoCount: row.photo_count,
    source: row.source as 'user' | 'smart',
    createdAt: row.created_at,
  }
}

export class AlbumRepository {
  constructor(private readonly db: Database.Database) {}

  upsert(accountId: string, album: AlbumInput): void {
    this.db
      .prepare(
        `INSERT INTO albums (id, account_id, remote_id, name, photo_count, source)
         VALUES (@id, @account_id, @remote_id, @name, @photo_count, @source)
         ON CONFLICT(account_id, remote_id) DO UPDATE SET
           name = excluded.name,
           photo_count = excluded.photo_count,
           source = excluded.source`,
      )
      .run({
        id: album.id,
        account_id: accountId,
        remote_id: album.remoteId,
        name: album.name,
        photo_count: album.photoCount ?? 0,
        source: album.source ?? 'user',
      })
  }

  list(accountId: string): AlbumRow[] {
    const rows = this.db
      .prepare('SELECT * FROM albums WHERE account_id = ? ORDER BY name')
      .all(accountId) as AlbumDBRow[]
    return rows.map(mapAlbum)
  }

  findByRemoteId(accountId: string, remoteId: string): AlbumRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM albums WHERE account_id = ? AND remote_id = ?')
      .get(accountId, remoteId) as AlbumDBRow | undefined
    return row ? mapAlbum(row) : undefined
  }
}
