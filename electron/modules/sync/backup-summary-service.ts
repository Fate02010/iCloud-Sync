import type { SyncItemRepository } from '@electron/database/repositories/sync-item-repo'
import type { BackupSummary } from '@shared/ipc-types'

export class BackupSummaryService {
  constructor(private readonly items: Pick<SyncItemRepository, 'getBackupSummary'>) {}

  summary(accountId: string): BackupSummary {
    return this.items.getBackupSummary(accountId)
  }
}
