import { createHash } from 'node:crypto'
import { basename, extname, join, parse, posix } from 'node:path'
import type { DownloadDirectoryStructure } from '@electron/database/repositories/settings-repo'

export interface SyncRelativePathInput {
  appleId: string
  filename: string
  takenAt: string
  remoteId: string
  directoryStructure: DownloadDirectoryStructure
  occupied: ReadonlySet<string>
}

export function resolveSyncRelativePath(input: SyncRelativePathInput): string {
  const safeAccount = safeSegment(input.appleId, 'account')
  const safeFilename = safeFilenameSegment(basename(input.filename))
  const date = new Date(input.takenAt)
  const year = Number.isNaN(date.getTime()) ? 'unknown' : String(date.getUTCFullYear()).padStart(4, '0')
  const month = Number.isNaN(date.getTime()) ? undefined : String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = Number.isNaN(date.getTime()) ? undefined : String(date.getUTCDate()).padStart(2, '0')
  const dateParts = input.directoryStructure === 'year'
    ? [year]
    : input.directoryStructure === 'year-month'
      ? [year, month ?? 'unknown']
      : input.directoryStructure === 'year-month-day'
        ? [year, month ?? 'unknown', day ?? 'unknown']
        : []
  const basePath = posix.join(safeAccount, ...dateParts, safeFilename)
  if (!input.occupied.has(basePath)) return basePath

  const parsed = parse(basePath)
  const suffix = createHash('sha256').update(input.remoteId).digest('hex').slice(0, 12)
  return posix.join(parsed.dir, `${parsed.name}--${suffix}${extname(parsed.base)}`)
}

export function stagingDirectoryFor(targetDir: string, runId: string): string {
  return join(targetDir, '.icloud-sync-staging', safeSegment(runId, 'run'))
}

function safeSegment(value: string, fallback: string): string {
  const normalized = Array.from(value.trim(), character => {
    const code = character.charCodeAt(0)
    return code < 32 || character === '/' || character === '\\' ? '_' : character
  }).join('')
  return normalized || fallback
}

function safeFilenameSegment(value: string): string {
  const normalized = safeSegment(value, 'unnamed')
  return normalized === '.' || normalized === '..' ? 'unnamed' : normalized
}
