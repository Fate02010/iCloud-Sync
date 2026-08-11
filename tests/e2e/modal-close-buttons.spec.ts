import { expect, test } from '@playwright/test'
import { launchFakeApp, loginViaUI, TEST_APPLE_ID, TEST_PASSWORD } from '../fixtures/fake-provider-data'

test('opens and closes photo detail with the unified modal close button', async () => {
  const handle = await launchFakeApp({ authMode: 'immediate' })
  try {
    const { page } = handle
    const consoleErrors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })
    await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)
    await expect(page.locator('[data-photo-remote-id]').first()).toBeVisible()

    await page.locator('[data-photo-remote-id]').first().click()
    const close = page.getByTestId('modal-close')
    await expect(close).toBeVisible()
    await expect(close).toHaveAttribute('aria-label', '关闭')
    await expect(page.locator('.app-modal-backdrop')).toHaveCSS('opacity', '1')

    for (const theme of ['light', 'dark', 'aurora']) {
      await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme)
      await page.screenshot({ path: `test-results/modal-close-photo-detail-${theme}.png`, fullPage: true })
    }

    await close.click()
    await expect(close).toBeHidden()
    await expect(page.locator('[data-photo-remote-id]').first()).toBeVisible()
    expect(consoleErrors).toEqual([])
  } finally {
    await handle.cleanup()
  }
})

test('keeps the local-media delete modal dimensions while using the shared close button', async () => {
  const handle = await launchFakeApp({ authMode: 'immediate', localMediaFixture: true })
  try {
    const { page } = handle
    const consoleErrors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })
    await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)
    await expect(page.locator('.photo-card')).toHaveCount(4)
    await page.click('a[href="#/local-media"]')
    await page.waitForURL(/#\/local-media$/, { timeout: 5000 })

    await page.locator('.local-media-card__check').first().click()
    await page.getByTestId('open-local-delete').click()
    const close = page.getByTestId('modal-close')
    await expect(close).toBeVisible()

    const bounds = await page.locator('.delete-modal').boundingBox()
    expect(bounds?.width).toBeGreaterThanOrEqual(450)
    expect(bounds?.width).toBeLessThanOrEqual(470)
    await page.screenshot({ path: 'test-results/modal-close-local-media-delete.png', fullPage: true })

    await close.click()
    await expect(close).toBeHidden()
    await expect(page.locator('.local-media-card')).toHaveCount(2)
    expect(consoleErrors).toEqual([])
  } finally {
    await handle.cleanup()
  }
})
