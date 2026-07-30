// Global test setup for Vitest.
// Provides mocks for Electron modules that are not available in the jsdom environment.

import { vi } from 'vitest'

// Mock Electron's ipcRenderer for renderer-process unit tests.
vi.mock('electron', () => ({
  ipcRenderer: {
    invoke: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  contextBridge: {
    exposeInMainWorld: vi.fn(),
  },
}))
