import { existsSync } from 'node:fs'
import { join } from 'node:path'

export interface EmbeddedEnginePathOptions {
  isPackaged: boolean
  resourcesPath: string
  platform: NodeJS.Platform
  arch: string
  fixturePath?: string
  exists?: (path: string) => boolean
}

export function resolveEmbeddedEnginePath(options: EmbeddedEnginePathOptions): string {
  if (!options.isPackaged && options.fixturePath) return options.fixturePath
  const architecture = options.arch === 'x64' ? 'x64' : 'arm64'
  const filename = options.platform === 'win32' ? 'embedded-media-engine.exe' : 'embedded-media-engine'
  const path = join(options.resourcesPath, 'embedded-media-engine', `${options.platform}-${architecture}`, 'embedded-media-engine', filename)
  if (!(options.exists ?? existsSync)(path)) throw new Error('embedded media engine resource is missing')
  return path
}
