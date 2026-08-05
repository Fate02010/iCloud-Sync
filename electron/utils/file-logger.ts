import { appendFile, chmod, mkdir, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { Logger } from './logger'
import { redact } from './logger'

const LOG_FILE_PREFIX = 'app-'
const LOG_FILE_SUFFIX = '.log'
const RETENTION_DAYS = 15
const DAILY_LOG_PATTERN = /^app-(\d{4}-\d{2}-\d{2})\.log$/
const SAFE_STRING_KEYS = new Set([
  'module',
  'operation',
  'accountId',
  'accountHash',
  'requestId',
  'hostname',
  'method',
  'outcome',
  'errorCode',
  'code',
  'networkMode',
  'strategy',
  'scopeType',
  'direction',
  'status',
  'scanKind',
  'provider',
  'source',
])

export interface FileLoggerOptions {
  logDir: string
  now?: () => Date
  diagnosticsEnabled?: boolean
}

interface LogRecord {
  timestamp: string
  level: 'debug' | 'info' | 'warn' | 'error'
  message: string
  context: unknown
}

/**
 * 主进程持久化日志：按本地自然日输出 NDJSON，并只保留最近十五天。
 * 写入失败不会影响业务调用。
 */
export class FileLogger implements Logger {
  private readonly now: () => Date
  private readonly diagnosticsEnabled: boolean
  private writeQueue: Promise<void> = Promise.resolve()
  private cleanedForDate: string | undefined

  constructor(private readonly options: FileLoggerOptions) {
    this.now = options.now ?? (() => new Date())
    this.diagnosticsEnabled = options.diagnosticsEnabled ?? false
  }

  info(message: string, ...args: unknown[]): void {
    this.enqueue('info', message, args)
  }

  warn(message: string, ...args: unknown[]): void {
    this.enqueue('warn', message, args)
  }

  error(message: string, ...args: unknown[]): void {
    this.enqueue('error', message, args)
  }

  debug(message: string, ...args: unknown[]): void {
    if (this.diagnosticsEnabled) this.enqueue('debug', message, args)
  }

  async flush(): Promise<void> {
    await this.writeQueue
  }

  private enqueue(
    level: LogRecord['level'],
    message: string,
    args: unknown[],
  ): void {
    const now = this.now()
    const record: LogRecord = {
      timestamp: now.toISOString(),
      level,
      message: sanitizeMessage(message),
      context: sanitizeContext(args.length === 1 ? args[0] : args),
    }
    const day = localDay(now)
    this.writeQueue = this.writeQueue
      .then(() => this.append(day, record))
      .catch(() => {
        console.error('[file-logger] unable to persist a log record')
      })
  }

  private async append(day: string, record: LogRecord): Promise<void> {
    await mkdir(this.options.logDir, { recursive: true, mode: 0o700 })
    if (this.cleanedForDate !== day) {
      await this.removeExpiredFiles(day)
      this.cleanedForDate = day
    }
    const filePath = join(this.options.logDir, `${LOG_FILE_PREFIX}${day}${LOG_FILE_SUFFIX}`)
    await appendFile(filePath, `${JSON.stringify(record)}\n`, { mode: 0o600 })
    await chmod(filePath, 0o600)
  }

  private async removeExpiredFiles(day: string): Promise<void> {
    const cutoff = parseLocalDay(day)
    cutoff.setDate(cutoff.getDate() - (RETENTION_DAYS - 1))
    const cutoffDay = localDay(cutoff)
    const entries = await readdir(this.options.logDir)
    await Promise.all(entries.map(async (entry) => {
      const match = DAILY_LOG_PATTERN.exec(entry)
      if (match && match[1] < cutoffDay) {
        await unlink(join(this.options.logDir, entry))
      }
    }))
  }
}

function localDay(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function parseLocalDay(value: string): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function sanitizeMessage(message: string): string {
  return message.length > 240 ? `${message.slice(0, 240)}…` : message
}

/** 仅保留为诊断模型定义的字符串字段，其他原始文本一律视为敏感信息。 */
function sanitizeContext(value: unknown, key?: string, depth = 0): unknown {
  if (depth > 4) return '[REDACTED]'
  if (value instanceof Error) return { name: value.name }
  const redacted = redact(value)
  if (typeof redacted === 'string') {
    return redacted === '[REDACTED]' || (key && SAFE_STRING_KEYS.has(key))
      ? redacted
      : '[REDACTED]'
  }
  if (Array.isArray(redacted)) {
    return redacted.map((item) => sanitizeContext(item, undefined, depth + 1))
  }
  if (redacted !== null && typeof redacted === 'object') {
    return Object.fromEntries(Object.entries(redacted as Record<string, unknown>)
      .map(([entryKey, entryValue]) => [
        entryKey,
        sanitizeContext(entryValue, entryKey, depth + 1),
      ]))
  }
  return redacted
}
