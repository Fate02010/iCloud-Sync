import { describe, expect, test } from 'vitest'
import { isFakeProviderEnabled } from '@electron/utils/runtime-mode'

describe('runtime mode', () => {
  test('never enables the fake provider in a packaged application', () => {
    expect(isFakeProviderEnabled(true, '1')).toBe(false)
  })

  test('permits the fake provider only for an unpackaged explicit test run', () => {
    expect(isFakeProviderEnabled(false, '1')).toBe(true)
    expect(isFakeProviderEnabled(false, undefined)).toBe(false)
  })
})
