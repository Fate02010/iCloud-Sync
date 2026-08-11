import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

const fixedThemes = ['light', 'dark', 'aurora', 'midnight', 'frost', 'forest', 'sakura']
const requiredTokens = [
  '--color-bg',
  '--color-surface',
  '--color-surface-hover',
  '--color-surface-active',
  '--color-card-border',
  '--color-divider',
  '--color-overlay',
  '--color-scrollbar',
  '--color-text-primary',
  '--color-text-secondary',
  '--color-text-tertiary',
  '--color-blue',
  '--color-blue-soft',
  '--color-green',
  '--color-red',
  '--color-orange',
  '--color-green-soft',
  '--color-red-soft',
  '--color-orange-soft',
  '--color-sidebar-bg',
  '--color-toolbar-bg',
  '--color-statusbar-bg',
  '--color-nav-active',
  '--color-badge-bg',
  '--color-badge-text',
  '--color-avatar-ring',
  '--color-empty-icon',
  '--backdrop-filter',
  '--shadow-sm',
  '--shadow-md',
]

const stylesheet = readFileSync(
  join(process.cwd(), 'src/assets/styles/variables.css'),
  'utf8',
)

describe('theme tokens', () => {
  test.each(fixedThemes)('%s defines every semantic color token', (theme) => {
    const block = stylesheet.match(
      new RegExp(`:root\\[data-theme=["']${theme}["']\\]\\s*\\{([\\s\\S]*?)\\}`),
    )?.[1]

    expect(block, `missing ${theme} theme block`).toBeDefined()
    for (const token of requiredTokens) {
      expect(block, `${theme} is missing ${token}`).toContain(`${token}:`)
    }
  })
})
