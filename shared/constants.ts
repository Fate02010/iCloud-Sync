export const APP_NAME = 'iCloud Sync'
export const APP_VERSION = '0.1.0'

export const DEFAULT_CONCURRENCY = 3
export const MIN_CONCURRENCY = 1
export const MAX_CONCURRENCY = 5

export const MAX_RETRY_ATTEMPTS = 3
export const RETRY_BACKOFF_BASE_MS = 1000

export const SESSION_CHECK_INTERVAL_MS = 5 * 60 * 1000
export const SESSION_EXPIRE_SOON_THRESHOLD_MS = 30 * 60 * 1000

export const PROGRESS_THROTTLE_MS = 500

export const THUMBNAIL_CACHE_MAX_MB = 500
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
