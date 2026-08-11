import type { Theme } from './theme'

export type SyncMode = 'initial' | 'incremental' | 'overwrite'
export type SyncFrequency = 'manual' | 'daily' | 'weekly'
export type SyncRunStatus =
  | 'scanning'
  | 'awaiting_confirmation'
  | 'syncing'
  | 'paused'
  | 'completed'
  | 'partial_failed'
  | 'cancelled'
export type SyncPauseReason = 'user' | 'network' | 'session_expired' | 'target_unavailable' | 'insufficient_space'

export interface SyncProfile {
  accountId: string
  targetDir: string
  targetVolumeIdentity: string
  syncFrequency: SyncFrequency
  initialSyncCompleted: boolean
  lastSuccessAt: string | null
  createdAt: string
  updatedAt: string
}

export interface BackupSummary {
  icloudCurrentItems: number
  backedUpCurrentItems: number
  retainedRemoteDeletedItems: number
  pendingItems: number
  failedItems: number
  lastCheckedAt: string | null
}

export interface SyncPreparation {
  runId: string
  mode: SyncMode
  status: 'awaiting_confirmation'
  scannedFiles: number
  candidateFiles: number
  candidatePhotos: number
  candidateVideos: number
  estimatedBytes: number
  targetFreeBytes: number
  reserveBytes: number
  overwriteExtraBytes: number
}

export interface SyncRunSnapshot {
  id: string
  accountId: string
  mode: SyncMode
  status: SyncRunStatus
  pauseReason?: SyncPauseReason
  scannedFiles: number
  candidateFiles: number
  completedFiles: number
  failedFiles: number
  estimatedBytes: number
  downloadedBytes: number
  speed: number
  eta: number
  currentFilename?: string
}

export interface SyncFailure {
  runId: string
  accountId: string
  code: string
  message: string
  recoverable: boolean
}

export interface ElectronAPI {
  auth: {
    login(appleId: string, password: string): Promise<AuthResult>
    verify2FA(code: string): Promise<AuthResult>
    restoreSession(): Promise<AuthResult>
    logout(accountId: string): Promise<void>
  }
  engine?: {
    authorize(): Promise<void>
    completeAuthorization(): Promise<AuthResult>
  }
  account: {
    list(): Promise<AccountInfo[]>
    switch(accountId: string): Promise<SwitchResult>
    remove(accountId: string): Promise<void>
  }
  photo: {
    list(options: PhotoListOptions): Promise<PaginatedResult<PhotoMetadata>>
    refresh(): Promise<void>
    summary(): Promise<CloudLibrarySummary>
    albums(): Promise<Album[]>
    thumbnail(photoId: string): Promise<string>
    detail(photoId: string): Promise<PhotoDetail>
  }
  previewCache: {
    getLimitMB(): Promise<PreviewCacheLimitMB>
    setLimitMB(value: PreviewCacheLimitMB): Promise<void>
    clear(): Promise<void>
  }
  download: {
    start(fileIds: string[], targetDir: string): Promise<string>
    pause(taskId: string): Promise<void>
    resume(taskId: string): Promise<void>
    cancel(taskId: string): Promise<void>
    retryFailed(taskId: string): Promise<void>
  }
  directBackup: {
    start(executablePath: string, targetDir: string): Promise<DirectBackupStatus>
    stop(): Promise<void>
    status(): Promise<DirectBackupStatus>
  }
  sync: {
    start(): Promise<void>
    /** A missing runId invokes the legacy selected-download sync path. */
    confirm(): Promise<string>
    confirm(runId: string): Promise<SyncRunSnapshot>
    profile(): Promise<SyncProfile | null>
    summary(): Promise<BackupSummary>
    configureTarget(targetDir: string): Promise<SyncProfile>
    setFrequency(frequency: SyncFrequency): Promise<SyncProfile>
    getFrequency(): Promise<SyncFrequency>
    prepare(mode?: SyncMode): Promise<SyncPreparation>
    pause(runId: string): Promise<SyncRunSnapshot>
    resume(runId: string): Promise<SyncRunSnapshot>
    cancel(runId: string): Promise<SyncRunSnapshot>
    retryFailed(runId: string): Promise<SyncRunSnapshot>
    status(runId: string): Promise<SyncRunSnapshot | null>
  }
  delete: {
    execute(fileIds: string[]): Promise<void>
  }
  localMedia: {
    list(options: LocalMediaListOptions): Promise<PaginatedResult<LocalMediaItem>>
    summary(): Promise<LocalMediaSummary>
    scan(fileIds?: string[]): Promise<LocalMediaBatchResult>
    redownload(fileIds: string[]): Promise<{ taskId: string }>
    clearRecords(fileIds: string[]): Promise<LocalMediaBatchResult>
    trash(fileIds: string[]): Promise<LocalMediaBatchResult>
    deleteBoth(fileIds: string[], confirmation: string): Promise<LocalMediaBatchResult>
    showInFolder(fileId: string): Promise<void>
    capabilities(): Promise<CloudDeleteCapability>
  }
  system: {
    selectDirectory(): Promise<string | null>
    getDiskSpace(path: string): Promise<DiskSpaceInfo>
    getStorageInfo(): Promise<StorageInfo>
  }
  settings: {
    get(): Promise<AccountSettings>
    update(settings: Partial<AccountSettings>): Promise<void>
  }
  network: {
    getMode(): Promise<NetworkMode>
    setMode(mode: NetworkMode): Promise<void>
  }
  history: {
    list(options: HistoryListOptions): Promise<PaginatedResult<HistoryTask>>
    detail(taskId: string): Promise<HistoryTaskDetail>
  }
}

export type NetworkMode = 'direct' | 'system'

export type PreviewCacheLimitMB = 512 | 1024 | 2048 | 5120

export interface MainToRendererEvents {
  'auth:status-changed': (status: AuthStatus) => void
  'account:switched': (account: AccountInfo) => void
  'photo:catalog-progress': (progress: CatalogProgressEvent) => void
  'download:progress': (progress: DownloadProgress) => void
  'download:complete': (result: DownloadResult) => void
  'download:error': (error: DownloadError) => void
  'sync:preview': (preview: SyncPreview) => void
  'sync:progress': (progress: SyncProgress) => void
  'sync:complete': (result: SyncResult) => void
  'sync:failed': (failure: SyncFailure) => void
  'delete:progress': (progress: DeleteProgress) => void
  'delete:result': (result: DeleteResult) => void
  'local-media:progress': (progress: LocalMediaProgress) => void
  'local-media:complete': (result: LocalMediaBatchResult) => void
  'network:mode-changed': (mode: NetworkMode) => void
}

/** Progress emitted while the account-scoped cloud metadata catalog is indexed. */
export interface CatalogProgressEvent {
  accountId: string
  catalog: CatalogSnapshot
}

export type AuthStatus =
  | 'not_authenticated'
  | 'authenticating'
  | 'waiting_2fa'
  | 'authenticated'
  | 'token_expired'
  | 'locked'

export interface AuthResult {
  status: AuthStatus
  userInfo?: UserInfo
  remainingAttempts?: number
  unlockAt?: number
  error?: { code: string; message: string }
}

export interface UserInfo {
  accountId: string
  appleId: string
  displayName: string
  avatarUrl?: string
}

export interface AccountInfo {
  id: string
  appleId: string
  displayName: string
  avatarUrl?: string
  status: AccountStatus
  isActive: boolean
}

export type AccountStatus = 'online' | 'offline' | 'token_expired' | 'removed'

export interface SwitchResult {
  status: 'switched' | 'need_reauth'
  account?: AccountInfo
  settings?: AccountSettings
  backgroundTasks?: string
}

export interface PhotoListOptions {
  accountId?: string
  page: number
  pageSize: number
  year?: number
  month?: number
  dateFrom?: string
  dateTo?: string
  type?: 'photo' | 'video' | 'all'
  albumId?: string
  /** Opaque, account/filter-bound continuation cursor returned by photo.list. */
  cursor?: string
}

export interface PhotoMetadata {
  id: string
  remoteId: string
  filename: string
  fileType: 'photo' | 'video'
  mimeType: string
  fileSize: number
  width: number
  height: number
  takenAt: string
  albumId?: string
  downloaded: boolean
  localPath?: string
}

export type LocalMediaStatus = 'unknown' | 'available' | 'missing'

export interface LocalMediaListOptions {
  page: number
  pageSize: number
  status?: LocalMediaStatus | 'all'
  type?: 'photo' | 'video' | 'all'
  /** Inclusive UTC day boundary in YYYY-MM-DD form. Must be paired with dateTo. */
  dateFrom?: string
  /** Exclusive UTC day boundary in YYYY-MM-DD form. Must be paired with dateFrom. */
  dateTo?: string
}

export interface LocalMediaItem extends PhotoMetadata {
  localPath: string
  localFileStatus: LocalMediaStatus
  localCheckedAt: string | null
}

export interface LocalMediaSummary {
  availableItems: number
  missingItems: number
  availableBytes: number
  lastCheckedAt: string | null
}

export interface CloudDeleteCapability {
  canDeleteCloud: boolean
  reason?: string
}

export interface LocalMediaFailure {
  fileId: string
  code: string
  message: string
}

export interface LocalMediaBatchResult {
  total: number
  succeeded: string[]
  failed: LocalMediaFailure[]
  remoteDeleted: string[]
  localTrashed: string[]
}

export interface LocalMediaProgress {
  operation: 'scan' | 'redownload' | 'clear-records' | 'trash' | 'delete-both'
  completed: number
  total: number
  currentFileId?: string
}

export interface PhotoDetail extends PhotoMetadata {
  checksum: string
  thumbnailUrl: string
}

/** 已保存到本机索引的云端图库统计；不是 Apple iCloud 配额。 */
export interface CloudLibrarySummary {
  indexedItems: number
  indexedPhotos: number
  indexedVideos: number
  downloadedItems: number
  downloadedBytes: number
}

export interface Album {
  id: string
  remoteId: string
  name: string
  photoCount: number
  source: 'user' | 'smart'
}

export interface PaginatedResult<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
  totalPages: number
  nextCursor?: string
  resetRequired?: boolean
  resetReason?: 'catalog-revision-changed' | 'filter-mismatch' | 'invalid-cursor'
  indexedTotal?: number
  completeness?: 'complete' | 'partial'
  source?: 'local' | 'cold-start' | 'targeted'
  catalog?: CatalogSnapshot
}

export interface CatalogSnapshot {
  status: 'idle' | 'locating' | 'partial' | 'scanning' | 'paused' | 'failed' | 'complete'
  strategy: 'local' | 'native-date-range' | 'ranked-date-seek' | 'sequential'
  scope: string
  indexedCount: number
  scannedCount: number
  totalCount?: number
  updatedAt?: string
  errorCode?: string
}

export interface DiskSpaceInfo {
  total: number
  free: number
  used: number
}

export interface StorageInfo {
  total: number
  used: number
  photos: number
  videos: number
  other: number
  free: number
}

export interface AccountSettings {
  downloadDir: string
  directoryStructure: 'year' | 'year-month' | 'year-month-day' | 'flat'
  concurrency: number
  autoRetry: boolean
  maxRetryAttempts: number
  resumeDownloads: boolean
  rememberLogin: boolean
  tlsValidation: boolean
  diskSpaceWarning: number
  language: 'zh-CN' | 'en-US'
  theme: Theme
}

export interface DownloadProgress {
  taskId: string
  totalFiles: number
  completedFiles: number
  failedFiles: number
  totalBytes: number
  downloadedBytes: number
  speed: number
  eta: number
  currentFile: string
}

export interface DownloadResult {
  taskId: string
  totalFiles: number
  completedFiles: number
  failedFiles: number
  totalBytes: number
  duration: number
}

export interface DownloadError {
  taskId: string
  fileId: string
  filename: string
  error: string
  retryCount: number
}

export interface DirectBackupStatus {
  state: 'idle' | 'running' | 'waiting_for_volume' | 'waiting_for_space' | 'stopped' | 'failed'
  volumeIdentity?: string
}

export interface SyncPreview {
  accountId: string
  newPhotos: number
  newVideos: number
  totalSize: number
}

export interface SyncProgress {
  accountId: string
  phase: 'scanning' | 'downloading'
  progress: number
  detail: string
  runId?: string
  snapshot?: SyncRunSnapshot
}

export interface SyncResult {
  accountId: string
  newFiles: number
  totalSize: number
  duration: number
  errors: number
  runId?: string
  status?: SyncRunStatus
}

export interface DeleteProgress {
  total: number
  completed: number
  currentFile: string
}

export interface DeleteResult {
  total: number
  deleted: number
  failed: number
  errors: Array<{ fileId: string; error: string }>
}

export interface HistoryListOptions {
  page: number
  pageSize: number
  status?: 'completed' | 'failed' | 'partial' | 'cancelled'
  search?: string
}

export interface HistoryTask {
  id: string
  accountId: string
  accountEmail: string
  totalFiles: number
  completedFiles: number
  failedFiles: number
  totalBytes: number
  status: 'completed' | 'failed' | 'partial' | 'cancelled'
  createdAt: string
  completedAt?: string
}

export interface HistoryTaskDetail extends HistoryTask {
  targetDir: string
  photos: number
  videos: number
  duration: number
  avgSpeed: number
  failedItems: Array<{
    filename: string
    error: string
    retryCount: number
  }>
}
