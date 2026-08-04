import { describe, expect, test } from 'vitest'
import { resolveUserDataPath } from '@electron/utils/user-data-path'

describe('resolveUserDataPath', () => {
  test('uses the stable product folder on macOS', () => {
    expect(resolveUserDataPath('/Users/test/Library/Application Support', 'darwin'))
      .toBe('/Users/test/Library/Application Support/icloud-sync')
  })

  test('uses the stable product folder on Windows', () => {
    expect(resolveUserDataPath('C:\\Users\\test\\AppData\\Roaming', 'win32'))
      .toBe('C:\\Users\\test\\AppData\\Roaming\\icloud-sync')
  })
})
