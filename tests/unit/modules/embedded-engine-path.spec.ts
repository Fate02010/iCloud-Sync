import { describe, expect, test } from 'vitest'

import { resolveEmbeddedEnginePath } from '@electron/modules/engine/embedded-engine-path'

describe('resolveEmbeddedEnginePath', () => {
  test('uses only packaged resources in production', () => {
    expect(resolveEmbeddedEnginePath({ isPackaged: true, resourcesPath: '/Resources', platform: 'darwin', arch: 'arm64', fixturePath: '/fixture', exists: () => true }))
      .toBe('/Resources/embedded-media-engine/darwin-arm64/embedded-media-engine/embedded-media-engine')
  })

  test('allows explicit fixture paths only for unpackaged tests', () => {
    expect(resolveEmbeddedEnginePath({ isPackaged: false, resourcesPath: '/Resources', platform: 'win32', arch: 'x64', fixturePath: '/fixture' }))
      .toBe('/fixture')
  })
})
