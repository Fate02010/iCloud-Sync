export const APP_NAME = 'iCloud Sync'
export const APP_VERSION = '0.1.0'

export const DEFAULT_CONCURRENCY = 3
export const MIN_CONCURRENCY = 1
export const MAX_CONCURRENCY = 5

export const MAX_RETRY_ATTEMPTS = 3
export const RETRY_BACKOFF_BASE_MS = 1000
export const THUMBNAIL_RECOVERY_PROBE_DELAY_MS = 30 * 1000

export const SESSION_CHECK_INTERVAL_MS = 5 * 60 * 1000
export const SESSION_EXPIRE_SOON_THRESHOLD_MS = 30 * 60 * 1000

export const PROGRESS_THROTTLE_MS = 500

export const THUMBNAIL_CACHE_MAX_MB = 500
export const CLOUD_MEDIA_PAGE_SIZE = 20
export const DEFAULT_PREVIEW_CACHE_MAX_MB = 2048
export const PREVIEW_CACHE_LIMITS_MB = [512, 1024, 2048, 5120] as const
export const DISK_SPACE_WARNING_DEFAULT_GB = 10

export const LOCKOUT_DURATION_MS = 5 * 60 * 1000
export const MAX_2FA_ATTEMPTS = 3

export const SUPPORTED_PHOTO_EXTENSIONS = ['.heic', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.tiff', '.bmp', '.raw']
export const SUPPORTED_VIDEO_EXTENSIONS = ['.mov', '.mp4', '.m4v', '.avi']

export const DIRECTORY_STRUCTURES = {
  'year': '{year}',
  'year-month': '{year}/{month}',
  'year-month-day': '{year}/{month}/{day}',
  'flat': '',
} as const

/** IPC channel names shared between preload and main process handlers. */
export const IPC_CHANNELS = {
  // Auth: renderer -> main
  AUTH_LOGIN: 'auth:login',
  AUTH_VERIFY_2FA: 'auth:verify-2fa',
  AUTH_LOGOUT: 'auth:logout',
  AUTH_RESTORE_SESSION: 'auth:restore-session',
  ENGINE_AUTHORIZE: 'engine:authorize',
  ENGINE_COMPLETE_AUTHORIZATION: 'engine:complete-authorization',
  // Auth: main -> renderer
  AUTH_STATUS_CHANGED: 'auth:status-changed',

  // Account: renderer -> main
  ACCOUNT_LIST: 'account:list',
  ACCOUNT_SWITCH: 'account:switch',
  ACCOUNT_REMOVE: 'account:remove',
  // Account: main -> renderer
  ACCOUNT_SWITCHED: 'account:switched',

  // Photo: renderer -> main
  PHOTO_LIST: 'photo:list',
  PHOTO_REFRESH: 'photo:refresh',
  PHOTO_SUMMARY: 'photo:summary',
  PHOTO_ALBUMS: 'photo:albums',
  PHOTO_THUMBNAIL: 'photo:thumbnail',
  PHOTO_DETAIL: 'photo:detail',
  // Photo: main -> renderer
  PHOTO_CATALOG_PROGRESS: 'photo:catalog-progress',
  PREVIEW_CACHE_GET_LIMIT: 'preview-cache:get-limit',
  PREVIEW_CACHE_SET_LIMIT: 'preview-cache:set-limit',
  PREVIEW_CACHE_CLEAR: 'preview-cache:clear',

  // Download: renderer -> main
  DOWNLOAD_START: 'download:start',
  DOWNLOAD_PAUSE: 'download:pause',
  DOWNLOAD_RESUME: 'download:resume',
  DOWNLOAD_CANCEL: 'download:cancel',
  DOWNLOAD_RETRY_FAILED: 'download:retry-failed',
  // Download: main -> renderer
  DOWNLOAD_PROGRESS: 'download:progress',
  DOWNLOAD_COMPLETE: 'download:complete',
  DOWNLOAD_ERROR: 'download:error',

  // Direct backup: renderer -> main
  DIRECT_BACKUP_START: 'direct-backup:start',
  DIRECT_BACKUP_STOP: 'direct-backup:stop',
  DIRECT_BACKUP_STATUS: 'direct-backup:status',

  // Sync: renderer -> main
  SYNC_START: 'sync:start',
  SYNC_CONFIRM: 'sync:confirm',
  SYNC_PROFILE: 'sync:profile',
  SYNC_SUMMARY: 'sync:summary',
  SYNC_CONFIGURE_TARGET: 'sync:configure-target',
  SYNC_SET_FREQUENCY: 'sync:set-frequency',
  SYNC_GET_FREQUENCY: 'sync:get-frequency',
  SYNC_PREPARE: 'sync:prepare',
  SYNC_PAUSE: 'sync:pause',
  SYNC_RESUME: 'sync:resume',
  SYNC_CANCEL: 'sync:cancel',
  SYNC_RETRY_FAILED: 'sync:retry-failed',
  SYNC_STATUS: 'sync:status',
  // Sync: main -> renderer
  SYNC_PREVIEW: 'sync:preview',
  SYNC_PROGRESS: 'sync:progress',
  SYNC_COMPLETE: 'sync:complete',
  SYNC_FAILED: 'sync:failed',

  // Delete: renderer -> main
  DELETE_EXECUTE: 'delete:execute',
  // Delete: main -> renderer
  DELETE_PROGRESS: 'delete:progress',
  DELETE_RESULT: 'delete:result',

  // Local media: renderer -> main
  LOCAL_MEDIA_LIST: 'local-media:list',
  LOCAL_MEDIA_SUMMARY: 'local-media:summary',
  LOCAL_MEDIA_SCAN: 'local-media:scan',
  LOCAL_MEDIA_REDOWNLOAD: 'local-media:redownload',
  LOCAL_MEDIA_CLEAR_RECORDS: 'local-media:clear-records',
  LOCAL_MEDIA_TRASH: 'local-media:trash',
  LOCAL_MEDIA_DELETE_BOTH: 'local-media:delete-both',
  LOCAL_MEDIA_SHOW_IN_FOLDER: 'local-media:show-in-folder',
  LOCAL_MEDIA_CAPABILITIES: 'local-media:capabilities',
  // Local media: main -> renderer
  LOCAL_MEDIA_PROGRESS: 'local-media:progress',
  LOCAL_MEDIA_COMPLETE: 'local-media:complete',

  // System: renderer -> main
  SYSTEM_SELECT_DIRECTORY: 'system:select-directory',
  SYSTEM_GET_DISK_SPACE: 'system:get-disk-space',
  SYSTEM_GET_STORAGE_INFO: 'system:get-storage-info',

  // Settings: renderer -> main
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  NETWORK_SETTINGS_GET: 'network-settings:get',
  NETWORK_SETTINGS_UPDATE: 'network-settings:update',
  // Network: main -> renderer
  NETWORK_MODE_CHANGED: 'network:mode-changed',

  // History: renderer -> main
  HISTORY_LIST: 'history:list',
  HISTORY_DETAIL: 'history:detail',
} as const

/** Channels that the main process sends to the renderer (events, not invoke). */
export const MAIN_TO_RENDERER_CHANNELS: readonly string[] = [
  IPC_CHANNELS.AUTH_STATUS_CHANGED,
  IPC_CHANNELS.ACCOUNT_SWITCHED,
  IPC_CHANNELS.PHOTO_CATALOG_PROGRESS,
  IPC_CHANNELS.DOWNLOAD_PROGRESS,
  IPC_CHANNELS.DOWNLOAD_COMPLETE,
  IPC_CHANNELS.DOWNLOAD_ERROR,
  IPC_CHANNELS.SYNC_PREVIEW,
  IPC_CHANNELS.SYNC_PROGRESS,
  IPC_CHANNELS.SYNC_COMPLETE,
  IPC_CHANNELS.SYNC_FAILED,
  IPC_CHANNELS.DELETE_PROGRESS,
  IPC_CHANNELS.DELETE_RESULT,
  IPC_CHANNELS.LOCAL_MEDIA_PROGRESS,
  IPC_CHANNELS.LOCAL_MEDIA_COMPLETE,
  IPC_CHANNELS.NETWORK_MODE_CHANGED,
] as const
