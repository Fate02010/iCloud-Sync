export const THEME_IDS = [
  'system',
  'light',
  'dark',
  'aurora',
  'midnight',
  'frost',
  'forest',
  'sakura',
] as const

export type Theme = (typeof THEME_IDS)[number]

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && THEME_IDS.some(theme => theme === value)
}
