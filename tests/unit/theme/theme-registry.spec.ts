import { describe, expect, test } from 'vitest'
import { THEME_IDS } from '@shared/theme'
import { THEME_OPTIONS } from '@/theme/theme-registry'

describe('theme registry', () => {
  test('contains one renderer option for every shared theme', () => {
    expect(THEME_OPTIONS.map(option => option.value)).toEqual(THEME_IDS)
    expect(new Set(THEME_OPTIONS.map(option => option.previewClass)).size).toBe(8)
  })
})
