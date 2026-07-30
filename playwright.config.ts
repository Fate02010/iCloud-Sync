import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60000,
  retries: 0,
  use: {
    trace: 'on-first-retry',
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
