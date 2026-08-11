import { describe, expect, test } from 'vitest'
import { THEME_IDS, isTheme } from '@shared/theme'

describe('theme domain', () => {
  test('defines system plus the seven prototype themes in display order', () => {
    expect(THEME_IDS).toEqual([
      'system',
      'light',
      'dark',
      'aurora',
      'midnight',
      'frost',
      'forest',
      'sakura',
    ])
  })

  test.each(THEME_IDS)('accepts %s', theme => {
    expect(isTheme(theme)).toBe(true)
  })

  test.each(['', 'auto', 'blue', null, 1])(
    'rejects unsupported theme %j',
    value => {
      expect(isTheme(value)).toBe(false)
    },
  )
})
