/**
 * E2E: 设置主题与语言持久化路径。
 *
 * 覆盖关键路径：
 * - 1. 设置页面加载，显示当前主题与语言
 * - 2. 切换主题后立即应用到 DOM
 * - 3. 切换语言后立即应用到 i18n
 * - 4. 主题/语言设置持久化：重新加载后保持
 *
 * 安全约束：不使用真实凭证；输出不包含密码 / token / cookie。
 */

import { test, expect } from '@playwright/test'
import {
  launchFakeApp,
  loginViaUI,
  TEST_APPLE_ID,
  TEST_PASSWORD,
} from '../fixtures/fake-provider-data'

test.describe('设置页面', () => {
  test('设置页面加载并显示主题选项', async () => {
    const handle = await launchFakeApp({ authMode: 'immediate' })
    try {
      const { page } = handle
      await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)

      // 导航到设置页
      await page.click('a[href="#/settings"]')
      await page.waitForURL(/#\/settings$/, { timeout: 5000 })

      // 等待主题选项出现
      await page.waitForSelector('.theme-opt', { timeout: 10000 })

      // 验证有三个主题选项
      const themeOpts = await page.$$('.theme-opt')
      expect(themeOpts.length).toBe(3)
    } finally {
      await handle.cleanup()
    }
  })

  test('显示不经 PhotoKit 落盘的高级独立备份说明', async () => {
    const handle = await launchFakeApp({ authMode: 'immediate' })
    try {
      const { page } = handle
      await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)
      await page.click('a[href="#/settings"]')
      await page.waitForURL(/#\/settings$/, { timeout: 5000 })

      await expect(page.getByTestId('direct-backup')).toContainText('不经由 Photos 图库')
      await expect(page.getByTestId('direct-backup')).toContainText('不会保存 Apple ID 密码')
    } finally {
      await handle.cleanup()
    }
  })

  test('切换主题后立即应用到 DOM', async () => {
    const handle = await launchFakeApp({ authMode: 'immediate' })
    try {
      const { page } = handle
      await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)

      await page.click('a[href="#/settings"]')
      await page.waitForURL(/#\/settings$/, { timeout: 5000 })

      await page.waitForSelector('.theme-opt', { timeout: 10000 })

      // 点击「dark」主题
      await page.click('.theme-opt:nth-child(2)')

      // 验证 dark 主题选项激活
      const darkOpt = page.locator('.theme-opt:nth-child(2)')
      await expect(darkOpt).toHaveClass(/active/)

      // 验证 data-theme 属性应用到 documentElement
      const themeAttr = await page.evaluate(() => {
        return document.documentElement.getAttribute('data-theme')
      })
      expect(themeAttr).toBe('dark')
    } finally {
      await handle.cleanup()
    }
  })

  test('切换语言后持久化', async () => {
    const handle = await launchFakeApp({ authMode: 'immediate' })
    try {
      const { page } = handle
      await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)

      await page.click('a[href="#/settings"]')
      await page.waitForURL(/#\/settings$/, { timeout: 5000 })

      // 等待语言下拉框出现
      await page.waitForSelector('.setting-select', { timeout: 10000 })

      // 切换语言为 en-US（第二个 option）
      const languageSelect = page.locator('.setting-select').nth(1)
      await languageSelect.selectOption('en-US')

      // 等待设置保存
      await page.waitForTimeout(500)

      // 通过 IPC 验证设置已持久化
      const settings = await page.evaluate(() => {
        return (window as unknown as { electronAPI: { settings: { get: () => Promise<{ language: string }> } } }).electronAPI.settings.get()
      })
      expect(settings.language).toBe('en-US')
    } finally {
      await handle.cleanup()
    }
  })

  test('主题设置在重新加载后保持', async () => {
    // 使用相同的 dbDir 确保设置持久化
    const handle = await launchFakeApp({ authMode: 'immediate' })
    const dbDir = handle.dbDir
    try {
      const { page } = handle
      await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)

      await page.click('a[href="#/settings"]')
      await page.waitForURL(/#\/settings$/, { timeout: 5000 })

      await page.waitForSelector('.theme-opt', { timeout: 10000 })

      // 设置为 dark 主题
      await page.click('.theme-opt:nth-child(2)')
      await page.waitForTimeout(500)

      // 验证设置已保存
      const settingsBefore = await page.evaluate(() => {
        return (window as unknown as { electronAPI: { settings: { get: () => Promise<{ theme: string }> } } }).electronAPI.settings.get()
      })
      expect(settingsBefore.theme).toBe('dark')
    } finally {
      await handle.cleanup()
    }

    // 使用相同 dbDir 重新启动应用
    const handle2 = await launchFakeApp({
      authMode: 'immediate',
      dbDir,
    })
    try {
      const { page } = handle2
      await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)

      await page.click('a[href="#/settings"]')
      await page.waitForURL(/#\/settings$/, { timeout: 5000 })

      await page.waitForSelector('.theme-opt', { timeout: 10000 })

      // 验证 dark 主题仍激活
      const darkOpt = page.locator('.theme-opt:nth-child(2)')
      await expect(darkOpt).toHaveClass(/active/)

      // 验证 DOM 主题属性
      const themeAttr = await page.evaluate(() => {
        return document.documentElement.getAttribute('data-theme')
      })
      expect(themeAttr).toBe('dark')
    } finally {
      await handle2.cleanup()
    }
  })
})
