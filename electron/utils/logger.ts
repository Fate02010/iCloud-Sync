import { createHash } from 'node:crypto'

/**
 * 日志模块：定义 Logger 接口并提供默认的 ConsoleLogger 实现。
 *
 * 安全约束（对齐 AGENTS.md 安全规范）：
 * - 实现方必须过滤 token / cookie / 密码 / 完整 Apple API header 等敏感字段。
 * - 路径字符串可能包含用户名，由调用方控制是否传入；ConsoleLogger 仅做字段级 redaction。
 *
 * 与 electron/modules/auth/auth-types.ts 中的 Logger 接口结构兼容（TypeScript 结构类型），
 * 此处作为 download 等模块的规范导入位置；后续可让 auth-types.ts 改为从此处 re-export。
 */

/** 敏感字段名（小写匹配）；命中即替换为 [REDACTED]。 */
const SENSITIVE_KEYS = [
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'cookie',
  'cookies',
  'password',
  'passwd',
  'secret',
  'apikey',
  'api_key',
  'session',
  'set-cookie',
  'x-apple-token',
  'x-apple-cookie',
  'x-mme-locality',
  'appleid',
  'email',
  'filename',
  'filepath',
  'localpath',
  'url',
  '2fa',
  'remoteid',
  'remoteidentifier',
  'photoid',
  'albumid',
  'signedurl',
  'signature',
] as const

const REDACTED = '[REDACTED]'

/** 判断字符串是否为敏感字段名（小写比较）。 */
function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase()
  return SENSITIVE_KEYS.some((s) => lower === s || lower.includes(s))
}

/** 递归净化对象中的敏感字段；非对象原样返回。 */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return value
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1))
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isSensitiveKey(k) ? REDACTED : redact(v, depth + 1)
    }
    return out
  }
  return value
}

/**
 * Returns a short one-way identifier for correlating account-scoped diagnostics.
 * Account IDs, Apple IDs and other identity values must never be logged directly.
 */
export function hashLogIdentifier(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 16)
}

/** Logger 接口：实现方必须保证不记录 token / cookie / 密码 / 完整 Apple API header。 */
export interface Logger {
  info(message: string, ...args: unknown[]): void
  warn(message: string, ...args: unknown[]): void
  error(message: string, ...args: unknown[]): void
  debug(message: string, ...args: unknown[]): void
}

export interface ConsoleLoggerOptions {
  /** 自定义输出流；默认使用 console。 */
  sink?: Pick<Console, 'log' | 'warn' | 'error' | 'info' | 'debug'>
  /** 最小日志级别；低于此级别的被丢弃。 */
  level?: LogLevel
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }

/**
 * ConsoleLogger：基于 console 的默认实现。
 * 对传入的 args 做敏感字段 redaction 后再输出；字符串 message 不做处理（调用方负责）。
 */
export class ConsoleLogger implements Logger {
  private readonly sink: NonNullable<ConsoleLoggerOptions['sink']>
  private readonly minLevel: number

  constructor(options: ConsoleLoggerOptions = {}) {
    this.sink = options.sink ?? console
    this.minLevel = LEVEL_ORDER[options.level ?? 'info']
  }

  info(message: string, ...args: unknown[]): void {
    this.emit('info', message, args)
  }

  warn(message: string, ...args: unknown[]): void {
    this.emit('warn', message, args)
  }

  error(message: string, ...args: unknown[]): void {
    this.emit('error', message, args)
  }

  debug(message: string, ...args: unknown[]): void {
    this.emit('debug', message, args)
  }

  private emit(level: LogLevel, message: string, args: unknown[]): void {
    if (LEVEL_ORDER[level] < this.minLevel) return
    const safeArgs = args.map((a) => redact(a))
    const fn = this.sink[level] ?? this.sink.log
    fn.call(this.sink, `[${level}] ${message}`, ...safeArgs)
  }
}

/** 创建默认 ConsoleLogger 实例的工厂。 */
export function createLogger(options?: ConsoleLoggerOptions): Logger {
  return new ConsoleLogger(options)
}
