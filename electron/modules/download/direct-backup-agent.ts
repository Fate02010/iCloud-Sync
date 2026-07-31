/**
 * macOS 独立文件备份代理。
 *
 * 该模块只构造和启动不携带凭证的 icloudpd copy-mode 命令。Apple ID 密码、
 * 2FA 与会话由用户在代理自身的认证流程中处理，绝不经过 Electron。
 */

import { spawn, type ChildProcess } from 'node:child_process'

const FORBIDDEN_ARGUMENT_PREFIXES = [
  '--password',
  '--mfa',
  '--auto-delete',
  '--delete-after-download',
  '--keep-icloud-recent-days',
] as const

export interface DirectBackupCommandInput {
  appleId: string
  targetDir: string
  intervalSeconds?: number
  /** 仅供受控集成扩展；所有参数都会经过删除与凭证安全检查。 */
  extraArgs?: readonly string[]
}

export interface DirectBackupStartInput extends DirectBackupCommandInput {
  executablePath: string
}

export interface DirectBackupRun {
  stop(): void
  onExit(listener: (exitCode: number | null, signal: NodeJS.Signals | null) => void): void
}

export interface ChildProcessPort {
  kill(signal?: NodeJS.Signals): boolean
  once(event: 'spawn', listener: () => void): this
  once(event: 'error', listener: (error: Error) => void): this
  once(event: 'exit', listener: (exitCode: number | null, signal: NodeJS.Signals | null) => void): this
}

export type SpawnProcess = (
  command: string,
  args: readonly string[],
  options: { stdio: 'ignore'; windowsHide: boolean },
) => ChildProcessPort

export interface IcloudPdBackupAgentOptions {
  spawnProcess?: SpawnProcess
}

export class DirectBackupAgentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DirectBackupAgentError'
  }
}

/**
 * 构造 copy-only 命令。故意不使用密码、MFA、删除和移动参数。
 */
export function buildIcloudPdArguments(input: DirectBackupCommandInput): string[] {
  assertNonEmpty(input.appleId, 'appleId')
  assertNonEmpty(input.targetDir, 'targetDir')
  const intervalSeconds = input.intervalSeconds ?? 3600
  if (!Number.isInteger(intervalSeconds) || intervalSeconds <= 0) {
    throw new DirectBackupAgentError('intervalSeconds must be a positive integer')
  }

  const extraArgs = [...(input.extraArgs ?? [])]
  for (const argument of extraArgs) {
    if (isForbiddenArgument(argument)) {
      throw new DirectBackupAgentError(`unsafe icloudpd argument is not allowed: ${argument}`)
    }
  }

  return [
    '--directory',
    input.targetDir,
    '--username',
    input.appleId,
    '--watch-with-interval',
    String(intervalSeconds),
    '--no-progress-bar',
    ...extraArgs,
  ]
}

/** 独立代理实现；不记录完整命令，避免泄露 Apple ID 和用户路径。 */
export class IcloudPdBackupAgent {
  private readonly spawnProcess: SpawnProcess

  constructor(options: IcloudPdBackupAgentOptions = {}) {
    this.spawnProcess = options.spawnProcess ?? defaultSpawnProcess
  }

  start(input: DirectBackupStartInput): Promise<DirectBackupRun> {
    assertNonEmpty(input.executablePath, 'executablePath')
    const args = buildIcloudPdArguments(input)
    return new Promise((resolve, reject) => {
      const child = this.spawnProcess(input.executablePath, args, {
        stdio: 'ignore',
        windowsHide: true,
      })
      child.once('error', (error) => {
        reject(new DirectBackupAgentError(`cannot start direct backup agent: ${error.message}`))
      })
      child.once('spawn', () => {
        resolve({
          stop: () => { child.kill('SIGTERM') },
          onExit: (listener) => { child.once('exit', listener) },
        })
      })
    })
  }
}

function isForbiddenArgument(argument: string): boolean {
  return FORBIDDEN_ARGUMENT_PREFIXES.some((prefix) => argument.startsWith(prefix))
}

function assertNonEmpty(value: string, name: string): void {
  if (value.trim() === '') {
    throw new DirectBackupAgentError(`${name} must be a non-empty string`)
  }
}

function defaultSpawnProcess(
  command: string,
  args: readonly string[],
  options: { stdio: 'ignore'; windowsHide: boolean },
): ChildProcessPort {
  return spawn(command, args, options) as ChildProcess
}
