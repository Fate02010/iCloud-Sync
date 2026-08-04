import { join, win32 } from 'node:path'

const USER_DATA_DIRECTORY = 'icloud-sync'

/** Keep persistent data independent from the install location and display name. */
export function resolveUserDataPath(appDataPath: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? win32.join(appDataPath, USER_DATA_DIRECTORY)
    : join(appDataPath, USER_DATA_DIRECTORY)
}
