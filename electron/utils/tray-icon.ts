import { join } from 'node:path'

export interface TrayIconPathOptions {
  platform: NodeJS.Platform
  isPackaged: boolean
  resourcesPath: string
  devRoot: string
}

export function trayIconFileFor(platform: NodeJS.Platform): 'tray-template.png' | 'tray.png' {
  return platform === 'darwin' ? 'tray-template.png' : 'tray.png'
}

export function resolveTrayIconPath(options: TrayIconPathOptions): string {
  const directory = options.isPackaged ? options.resourcesPath : join(options.devRoot, 'build')
  return join(directory, trayIconFileFor(options.platform))
}
