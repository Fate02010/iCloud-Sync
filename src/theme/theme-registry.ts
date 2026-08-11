import type { Theme } from '@shared/theme'

export type ThemeLabelKey =
  | 'themeAuto'
  | 'themeLight'
  | 'themeDark'
  | 'themeAurora'
  | 'themeMidnight'
  | 'themeFrost'
  | 'themeForest'
  | 'themeSakura'

export interface ThemeOption {
  value: Theme
  labelKey: ThemeLabelKey
  previewClass: string
}

export const THEME_OPTIONS: readonly ThemeOption[] = [
  { value: 'system', labelKey: 'themeAuto', previewClass: 'theme-preview-system' },
  { value: 'light', labelKey: 'themeLight', previewClass: 'theme-preview-light' },
  { value: 'dark', labelKey: 'themeDark', previewClass: 'theme-preview-dark' },
  { value: 'aurora', labelKey: 'themeAurora', previewClass: 'theme-preview-aurora' },
  { value: 'midnight', labelKey: 'themeMidnight', previewClass: 'theme-preview-midnight' },
  { value: 'frost', labelKey: 'themeFrost', previewClass: 'theme-preview-frost' },
  { value: 'forest', labelKey: 'themeForest', previewClass: 'theme-preview-forest' },
  { value: 'sakura', labelKey: 'themeSakura', previewClass: 'theme-preview-sakura' },
]
