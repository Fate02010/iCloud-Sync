/**
 * E2E: iCloud 资料概览。
 *
 * 覆盖：显示账号隔离的本地索引统计，不把 Apple 云端容量伪造成 0 B，
 * 且不再用照片占位网格作为容量视图。
 */

import { expect, test } from '@playwright/test'
import {
  launchFakeApp,
  loginViaUI,
  TEST_APPLE_ID,
  TEST_PASSWORD,
} from '../fixtures/fake-provider-data'

test.describe('iCloud 资料概览', () => {
  test('显示本地索引统计而非伪造云端容量', async () => {
    const handle = await launchFakeApp({ authMode: 'immediate' })
    try {
      const { page } = handle
      await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)
      await page.click('a[href="#/icloud"]')
      await page.waitForURL(/#\/icloud$/, { timeout: 5000 })

      await expect(page.getByTestId('indexed-items')).toHaveText('4')
      await expect(page.getByTestId('indexed-photos')).toHaveText('3')
      await expect(page.getByTestId('indexed-videos')).toHaveText('1')
      await expect(page.getByTestId('downloaded-items')).toHaveText('2')
      await expect(page.locator('.photo-placeholder')).toHaveCount(0)
      await expect(page.locator('.storage-ring')).toHaveCount(0)
      await expect(page.locator('.quota-card')).toContainText('暂不可用')
    } finally {
      await handle.cleanup()
    }
  })
})
