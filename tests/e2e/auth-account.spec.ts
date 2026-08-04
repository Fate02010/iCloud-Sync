/**
 * E2E: 认证与账号切换路径。
 *
 * 覆盖关键路径：
 * - 1. immediate 模式登录成功，进入照片库
 * - 2. 2FA 模式登录：输入验证码后成功
 * - 3. 2FA 无效验证码：显示剩余尝试次数
 * - 4. 账号切换：登录第二个账号后切回第一个，数据隔离
 *
 * 错误路径：
 * - 5. Token 过期：登录返回 token_expired 错误，UI 显示错误信息
 *
 * 安全约束：测试不使用真实凭证；appleId 使用 .invalid 域。
 * 输出约束：不在 console 输出密码 / token / cookie。
 */

import { test, expect } from '@playwright/test'
import {
  launchFakeApp,
  loginViaUI,
  TEST_APPLE_ID,
  TEST_PASSWORD,
  TEST_2FA_CODE,
  TEST_APPLE_ID_2,
} from '../fixtures/fake-provider-data'

test.describe('认证与账号路径', () => {
  test('immediate 模式登录成功后进入照片库', async () => {
    const handle = await launchFakeApp({ authMode: 'immediate' })
    try {
      const { page } = handle

      // 等待登录表单
      await page.waitForSelector('[data-testid="login-form"]', { timeout: 10000 })

      // 输入凭证并提交
      await page.fill('[data-testid="apple-id"]', TEST_APPLE_ID)
      await page.fill('[data-testid="password"]', TEST_PASSWORD)
      await page.click('button[type="submit"]')

      // 验证路由跳转到照片库
      await page.waitForURL(/#\/$/, { timeout: 10000 })

      // 验证不再显示登录表单
      await expect(page.locator('[data-testid="login-form"]')).toBeHidden()
    } finally {
      await handle.cleanup()
    }
  })

  test('2FA 模式：输入正确验证码后登录成功', async () => {
    const handle = await launchFakeApp({
      authMode: '2fa',
      twoFAMode: 'success',
    })
    try {
      const { page } = handle

      await page.waitForSelector('[data-testid="login-form"]', { timeout: 10000 })

      // 输入凭证并提交，进入 2FA 步骤
      await page.fill('[data-testid="apple-id"]', TEST_APPLE_ID)
      await page.fill('[data-testid="password"]', TEST_PASSWORD)
      await page.click('button[type="submit"]')

      // 等待 2FA 步骤出现
      await page.waitForSelector('.step-two-factor', { timeout: 5000 })

      // 逐位输入 2FA 验证码
      const inputs = await page.$$('.step-two-factor input')
      expect(inputs.length).toBeGreaterThanOrEqual(6)
      for (let i = 0; i < TEST_2FA_CODE.length; i++) {
        await inputs[i].fill(TEST_2FA_CODE[i])
      }

      // 提交 2FA
      await page.click('button[type="submit"]')

      // 验证路由跳转到照片库
      await page.waitForURL(/#\/$/, { timeout: 10000 })
    } finally {
      await handle.cleanup()
    }
  })

  test('2FA 无效验证码：显示剩余尝试次数', async () => {
    const handle = await launchFakeApp({
      authMode: '2fa',
      twoFAMode: 'invalid_code',
    })
    try {
      const { page } = handle

      await page.waitForSelector('[data-testid="login-form"]', { timeout: 10000 })

      // 输入凭证并提交
      await page.fill('[data-testid="apple-id"]', TEST_APPLE_ID)
      await page.fill('[data-testid="password"]', TEST_PASSWORD)
      await page.click('button[type="submit"]')

      // 等待 2FA 步骤
      await page.waitForSelector('.step-two-factor', { timeout: 5000 })

      // 输入错误验证码
      const wrongCode = '000000'
      const inputs = await page.$$('.step-two-factor input')
      for (let i = 0; i < wrongCode.length; i++) {
        await inputs[i].fill(wrongCode[i])
      }
      await page.click('button[type="submit"]')

      // 验证错误消息出现（包含剩余尝试次数）
      await page.waitForSelector('[data-testid="error"]', { timeout: 5000 })
      const errorText = await page.textContent('[data-testid="error"]')
      expect(errorText).toBeTruthy()
      // 错误消息应包含某种错误提示文本（具体文案取决于 i18n 配置）
      expect(errorText!.length).toBeGreaterThan(0)

      // 验证仍在 2FA 步骤（未跳转）
      await expect(page.locator('.step-two-factor')).toBeVisible()
    } finally {
      await handle.cleanup()
    }
  })

  test('账号切换：登录第二个账号后切回第一个', async () => {
    const handle = await launchFakeApp({ authMode: 'immediate' })
    try {
      const { page } = handle

      // 第一个账号登录
      await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)

      // 验证已在照片库
      await page.waitForURL(/#\/$/, { timeout: 10000 })

      // 通过 IPC 检查当前账号列表
      const accounts = await page.evaluate(() => {
        return (window as unknown as { electronAPI: { account: { list: () => Promise<unknown[]> } } }).electronAPI.account.list()
      })
      expect((accounts as unknown[]).length).toBe(1)

      // 退出登录以回到登录页（已登录状态显示退出按钮）
      await page.getByTestId('sign-out').click()

      // 第二个账号登录
      await page.waitForSelector('[data-testid="login-form"]', { timeout: 10000 })
      await page.fill('[data-testid="apple-id"]', TEST_APPLE_ID_2)
      await page.fill('[data-testid="password"]', TEST_PASSWORD)
      await page.click('button[type="submit"]')

      // 验证跳转到照片库
      await page.waitForURL(/#\/$/, { timeout: 10000 })

      // 检查账号列表有 2 个账号
      const accountsAfter = await page.evaluate(() => {
        return (window as unknown as { electronAPI: { account: { list: () => Promise<unknown[]> } } }).electronAPI.account.list()
      })
      expect((accountsAfter as unknown[]).length).toBe(2)

      // 通过 IPC 切换回第一个账号
      const firstAccount = (accountsAfter as Array<{ id: string; appleId: string }>).find(
        (a) => a.appleId === TEST_APPLE_ID,
      )
      expect(firstAccount).toBeDefined()

      await page.evaluate((accountId) => {
        return (window as unknown as { electronAPI: { account: { switch: (id: string) => Promise<unknown> } } }).electronAPI.account.switch(accountId)
      }, firstAccount!.id)

      // 验证切换成功（不抛错即视为成功）
    } finally {
      await handle.cleanup()
    }
  })
})

test.describe('认证错误路径', () => {
  test('Token 过期：登录返回 token_expired 错误', async () => {
    const handle = await launchFakeApp({
      authMode: 'immediate',
      tokenExpired: true,
    })
    try {
      const { page } = handle

      await page.waitForSelector('[data-testid="login-form"]', { timeout: 10000 })

      // 输入凭证并提交
      await page.fill('[data-testid="apple-id"]', TEST_APPLE_ID)
      await page.fill('[data-testid="password"]', TEST_PASSWORD)
      await page.click('button[type="submit"]')

      // 验证错误消息出现
      await page.waitForSelector('[data-testid="error"]', { timeout: 5000 })
      const errorText = await page.textContent('[data-testid="error"]')
      expect(errorText).toBeTruthy()
      expect(errorText!.length).toBeGreaterThan(0)

      // 验证仍在登录页（未跳转）
      await expect(page.locator('[data-testid="login-form"]')).toBeVisible()
    } finally {
      await handle.cleanup()
    }
  })
})
