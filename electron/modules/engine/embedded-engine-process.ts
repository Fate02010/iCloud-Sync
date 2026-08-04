import { randomBytes } from 'node:crypto'
import { spawn, type ChildProcess, type SpawnOptionsWithoutStdio } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'
import type { EmbeddedEngineReady } from './engine-types'
import type { NetworkMode } from '@shared/ipc-types'

const ENGINE_READY_TIMEOUT_MS = 30_000

export interface EmbeddedEngineProcess {
  clientToken: string
  ready: Promise<EmbeddedEngineReady>
  stop(): void
}

export interface EmbeddedEngineOptions {
  dataDirectory?: string
  networkMode?: NetworkMode
}

export type EngineSpawner = (command: string, args: string[], options: Omit<SpawnOptionsWithoutStdio, 'stdio'> & { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] }) => ChildProcess

export function startEmbeddedEngine(enginePath: string, optionsOrSpawner?: string | EmbeddedEngineOptions | EngineSpawner, spawnProcess: EngineSpawner = spawn as EngineSpawner): EmbeddedEngineProcess {
  const dataDirectory = typeof optionsOrSpawner === 'string'
    ? optionsOrSpawner
    : typeof optionsOrSpawner === 'object' ? optionsOrSpawner.dataDirectory : undefined
  const networkMode = typeof optionsOrSpawner === 'object' && optionsOrSpawner.networkMode === 'system'
    ? 'system'
    : 'direct'
  const spawnEngine = typeof optionsOrSpawner === 'function' ? optionsOrSpawner : spawnProcess
  const clientToken = randomBytes(32).toString('base64url')
  const child = spawnEngine(enginePath, [], {
    shell: false,
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
    env: { ...process.env, ICLOUD_ENGINE_TOKEN: clientToken, ICLOUD_ENGINE_READY_FD: '3', ICLOUD_ENGINE_NETWORK_MODE: networkMode, ...(dataDirectory ? { ICLOUD_ENGINE_DATA_DIR: dataDirectory } : {}) },
  })
  const readiness = child.stdio?.[3] as Readable | undefined
  if (!readiness) throw new Error('embedded engine did not expose readiness descriptor')

  const ready = new Promise<EmbeddedEngineReady>((resolve, reject) => {
    const reader = createInterface({ input: readiness })
    const timer = setTimeout(() => {
      reader.close()
      child.kill()
      reject(new Error('embedded engine readiness timed out'))
    }, ENGINE_READY_TIMEOUT_MS)
    reader.once('line', line => {
      clearTimeout(timer)
      reader.close()
      try {
        const value: unknown = JSON.parse(line)
        if (!isReady(value)) throw new Error('invalid embedded engine readiness record')
        resolve(value)
      } catch (error) {
        reject(error)
      }
    })
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`embedded engine exited before ready: ${code}`)) })
  })

  return { clientToken, ready, stop: () => child.kill() }
}

function isReady(value: unknown): value is EmbeddedEngineReady {
  return Boolean(value) && typeof value === 'object' && Number.isInteger((value as EmbeddedEngineReady).port)
    && (value as EmbeddedEngineReady).port > 0 && (value as EmbeddedEngineReady).port < 65536
}
