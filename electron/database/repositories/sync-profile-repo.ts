import type Database from 'better-sqlite3'

export type SyncFrequency = 'manual' | 'daily' | 'weekly'

export interface SyncProfileRow {
  accountId: string
  targetDir: string
  targetVolumeIdentity: string
  syncFrequency: SyncFrequency
  initialSyncCompleted: boolean
  lastSuccessAt: string | null
  createdAt: string
  updatedAt: string
}

export interface SyncProfileInput {
  targetDir: string
  targetVolumeIdentity: string
  syncFrequency?: SyncFrequency
  initialSyncCompleted?: boolean
  lastSuccessAt?: string | null
}

interface SyncProfileDbRow {
  account_id: string
  target_dir: string
  target_volume_identity: string
  sync_frequency: string
  initial_sync_completed: number
  last_success_at: string | null
  created_at: string
  updated_at: string
}

function mapProfile(row: SyncProfileDbRow): SyncProfileRow {
  return {
    accountId: row.account_id,
    targetDir: row.target_dir,
    targetVolumeIdentity: row.target_volume_identity,
    syncFrequency: row.sync_frequency as SyncFrequency,
    initialSyncCompleted: row.initial_sync_completed === 1,
    lastSuccessAt: row.last_success_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export class SyncProfileRepository {
  constructor(private readonly db: Database.Database) {}

  get(accountId: string): SyncProfileRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM sync_profiles WHERE account_id = ?')
      .get(accountId) as SyncProfileDbRow | undefined
    return row ? mapProfile(row) : undefined
  }

  upsert(accountId: string, input: SyncProfileInput): void {
    const existing = this.get(accountId)
    const initialSyncCompleted = input.initialSyncCompleted
      ?? existing?.initialSyncCompleted
      ?? false
    this.db
      .prepare(
        `INSERT INTO sync_profiles (
          account_id, target_dir, target_volume_identity, sync_frequency,
          initial_sync_completed, last_success_at
        ) VALUES (
          @account_id, @target_dir, @target_volume_identity, @sync_frequency,
          @initial_sync_completed, @last_success_at
        )
        ON CONFLICT(account_id) DO UPDATE SET
          target_dir = excluded.target_dir,
          target_volume_identity = excluded.target_volume_identity,
          sync_frequency = excluded.sync_frequency,
          initial_sync_completed = excluded.initial_sync_completed,
          last_success_at = excluded.last_success_at,
          updated_at = datetime('now')`,
      )
      .run({
        account_id: accountId,
        target_dir: input.targetDir,
        target_volume_identity: input.targetVolumeIdentity,
        sync_frequency: input.syncFrequency ?? 'manual',
        initial_sync_completed: initialSyncCompleted ? 1 : 0,
        last_success_at: input.lastSuccessAt ?? null,
      })
  }

  updateFrequency(accountId: string, frequency: SyncFrequency): void {
    this.db
      .prepare(
        `UPDATE sync_profiles
         SET sync_frequency = ?, updated_at = datetime('now')
         WHERE account_id = ?`,
      )
      .run(frequency, accountId)
  }

  markInitialSyncCompleted(accountId: string, lastSuccessAt: string): void {
    this.db
      .prepare(
        `UPDATE sync_profiles
         SET initial_sync_completed = 1,
             last_success_at = ?,
             updated_at = datetime('now')
         WHERE account_id = ?`,
      )
      .run(lastSuccessAt, accountId)
  }
}
