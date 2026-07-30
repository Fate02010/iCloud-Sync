import { defineConfig } from '@playwright/test'

/**
 * Playwright E2E 配置：Electron 应用测试。
 *
 * - globalSetup 在测试前执行 `vite build`，确保 dist/ 和 dist-electron/ 产物存在。
 * - 测试通过 _electron.launch 启动 Electron，不使用 baseURL。
 * - 输出抑制密码 / token / cookie：测试中不输出 IPC 参数或环境变量。
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60000,
  expect: {
    timeout: 10000,
  },
  retries: 0,
  globalTimeout: 600000,
  // 输出目录隔离测试产物，避免污染源码
  outputDir: './test-results/e2e',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'electron',
      use: {
        // Electron tests launch the app via _electron.launch in fixtures
        // rather than via a baseURL, so no browser config is needed here.
      },
    },
  ],
})
