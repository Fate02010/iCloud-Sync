/**
 * E2E：本地媒体库管理。
 *
 * 夹具只在 fake provider 下创建隔离 SQLite 记录与临时本地文件；
 * 不访问 Apple endpoint，也不调用或模拟成功的云端删除。
 */

import { expect, test } from '@playwright/test'
import {
  launchFakeApp,
  loginViaUI,
  TEST_APPLE_ID,
  TEST_PASSWORD,
} from '../fixtures/fake-provider-data'

async function openLocalMedia(page: import('@playwright/test').Page): Promise<void> {
  await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)
  // Fake PhotoService 在首次云端列表请求时写入本地媒体夹具；等待列表出现后再进入管理页，避免并发加载竞态。
  await expect(page.locator('.photo-card')).toHaveCount(4)
  await page.click('a[href="#/local-media"]')
  await page.waitForURL(/#\/local-media$/, { timeout: 5000 })
  await expect(page.getByTestId('local-media-view')).toBeVisible()
}

test.describe('本地媒体库管理', () => {
  test('检查缺失项、重新下载任务并清除本地记录', async () => {
    const handle = await launchFakeApp({ authMode: 'immediate', localMediaFixture: true })
    try {
      const { page } = handle
      await openLocalMedia(page)

      await expect(page.locator('.local-media-card')).toHaveCount(2)
      await page.getByTestId('local-media-status').selectOption('missing')
      await expect(page.locator('.local-media-card')).toHaveCount(1)
      await expect(page.locator('.local-media-card')).toContainText('garden.jpg')

      await page.evaluate(async (downloadDir) => {
        await window.electronAPI.settings.update({ downloadDir })
      }, `${handle.dbDir}/redownload-target`)
      await page.getByRole('button', { name: '重新下载' }).click()
      await expect(page.getByTestId('local-media-operation-errors')).toHaveCount(0)

      await page.getByRole('button', { name: '清除本地记录' }).click()
      await expect(page.locator('.local-media-card')).toHaveCount(0)
      await expect(page.getByTestId('local-media-empty')).toBeVisible()

      // 清除的是本地受管理记录；云端照片列表仍然存在。
      await page.click('a[href="#/"]')
      await page.waitForURL(/#\/$/, { timeout: 5000 })
      await expect(page.locator('.photo-card')).toHaveCount(4)
    } finally {
      await handle.cleanup()
    }
  })

  test('检查本地文件并将可用文件移入回收站', async () => {
    const handle = await launchFakeApp({ authMode: 'immediate', localMediaFixture: true })
    try {
      const { page } = handle
      await openLocalMedia(page)

      await page.getByTestId('scan-local-media').click()
      await expect(page.getByTestId('local-media-status')).toHaveValue('all')
      await page.getByTestId('local-media-status').selectOption('available')
      await expect(page.locator('.local-media-card')).toHaveCount(1)
      await expect(page.locator('.local-media-card')).toContainText('portrait.jpg')

      await page.locator('.local-media-card__check').click()
      await page.getByTestId('open-local-delete').click()
      await expect(page.getByTestId('delete-cloud-toggle')).toBeDisabled()
      await page.getByTestId('confirm-delete').click()

      await expect(page.locator('.local-media-card')).toHaveCount(0)
      await expect(page.getByTestId('local-media-empty')).toBeVisible()
    } finally {
      await handle.cleanup()
    }
  })

  test('云端删除能力禁用且不会提交双端删除', async () => {
    const handle = await launchFakeApp({ authMode: 'immediate', localMediaFixture: true })
    try {
      const { page } = handle
      await openLocalMedia(page)

      await page.locator('.local-media-card__check').first().click()
      await page.getByTestId('open-local-delete').click()
      await expect(page.getByTestId('delete-cloud-toggle')).toBeDisabled()
      await expect(page.getByTestId('cloud-delete-confirmation')).toHaveCount(0)
      await page.getByRole('button', { name: '取消' }).click()
    } finally {
      await handle.cleanup()
    }
  })
})
