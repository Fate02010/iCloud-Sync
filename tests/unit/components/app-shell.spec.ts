import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import AppShell from '@/components/ui/app-shell.vue'
import { createAppRouter, isAuthenticated } from '@/router'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'en-US',
    fallbackLocale: 'zh-CN',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

function makeRouter() {
  return createAppRouter(createMemoryHistory())
}

describe('AppShell', () => {
  beforeEach(() => {
    isAuthenticated.value = true
  })

  afterEach(() => {
    delete document.documentElement.dataset.theme
    isAuthenticated.value = false
  })

  describe('navigation', () => {
    it('exposes the seven document-defined routes', async () => {
      const router = makeRouter()
      const wrapper = mount(AppShell, {
        global: { plugins: [createPinia(), router, makeI18n()] },
      })
      await flushPromises()
      const text = wrapper.text()
      expect(text).toContain('Photos')
      expect(text).toContain('Albums')
      expect(text).toContain('Downloads')
      expect(text).toContain('iCloud')
      expect(text).toContain('History')
      expect(text).toContain('Settings')
      expect(text).toContain('Sign In')
    })

    it('redirects unauthenticated visits to business routes to login', async () => {
      isAuthenticated.value = false
      const router = makeRouter()
      mount(AppShell, { global: { plugins: [createPinia(), router, makeI18n()] } })
      await router.isReady()
      await router.push('/albums')
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('login')
    })
  })

  describe('window interaction', () => {
    it('renders a dedicated full-width drag region outside interactive content', () => {
      const router = makeRouter()
      const wrapper = mount(AppShell, {
        global: { plugins: [createPinia(), router, makeI18n()] },
      })

      const dragRegion = wrapper.find('[data-testid="window-drag-region"]')
      expect(dragRegion.exists()).toBe(true)
      expect(dragRegion.attributes('aria-hidden')).toBe('true')
    })
  })

  describe('scroll containment', () => {
    it('allows a nested library scroller to shrink inside the app frame', () => {
      const source = readFileSync(join(process.cwd(), 'src/components/ui/app-shell.vue'), 'utf8')

      expect(source).toMatch(/\.app-main\s*\{[\s\S]*?min-height:\s*0;[\s\S]*?overflow:\s*hidden;/)
    })
  })

  describe('theme', () => {
    it('applies the light theme to the document root', () => {
      const router = makeRouter()
      mount(AppShell, {
        props: { theme: 'light' },
        global: { plugins: [createPinia(), router, makeI18n()] },
      })
      expect(document.documentElement.dataset.theme).toBe('light')
    })

    it('applies the dark theme to the document root', () => {
      const router = makeRouter()
      mount(AppShell, {
        props: { theme: 'dark' },
        global: { plugins: [createPinia(), router, makeI18n()] },
      })
      expect(document.documentElement.dataset.theme).toBe('dark')
    })

    it('clears the theme attribute for the system theme', () => {
      const router = makeRouter()
      mount(AppShell, {
        props: { theme: 'system' },
        global: { plugins: [createPinia(), router, makeI18n()] },
      })
      expect(document.documentElement.dataset.theme).toBeUndefined()
    })
  })
})
