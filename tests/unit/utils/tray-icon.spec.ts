import { describe, expect, test } from 'vitest'
import {
  resolveTrayIconPath,
  trayIconFileFor,
} from '@electron/utils/tray-icon'

describe('tray icon resource selection', () => {
  test('uses the monochrome template asset on macOS', () => {
    expect(trayIconFileFor('darwin')).toBe('tray-template.png')
  })

  test('uses the colored asset on Windows and other platforms', () => {
    expect(trayIconFileFor('win32')).toBe('tray.png')
    expect(trayIconFileFor('linux')).toBe('tray.png')
  })

  test('resolves packaged assets from application resources', () => {
    expect(resolveTrayIconPath({
      platform: 'darwin',
      isPackaged: true,
      resourcesPath: '/app/Resources',
      devRoot: '/project',
    })).toBe('/app/Resources/tray-template.png')
  })

  test('resolves development assets from the project build directory', () => {
    expect(resolveTrayIconPath({
      platform: 'win32',
      isPackaged: false,
      resourcesPath: '/app/Resources',
      devRoot: '/project',
    })).toBe('/project/build/tray.png')
  })
})
