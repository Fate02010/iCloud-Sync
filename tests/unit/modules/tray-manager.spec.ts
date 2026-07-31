import { describe, test, expect, beforeEach, vi, type Mock } from 'vitest'

/**
 * TrayManager 单元测试。
 *
 * 在 jsdom 环境中 Electron 模块不可用，必须通过 vi.mock 替换。
 * vi.hoisted 保证 mock 实例在 vi.mock 工厂内可访问，且测试可断言。
 */
const mocks = vi.hoisted(() => {
  const tray = {
    setContextMenu: vi.fn(),
    on: vi.fn(),
    destroy: vi.fn(),
    setToolTip: vi.fn(),
    setTitle: vi.fn(),
    setImage: vi.fn(),
  }
  const menu = {
    buildFromTemplate: vi.fn(
      <T,>(template: T[]): T[] => template,
    ),
  }
  const app = {
    quit: vi.fn(),
    isQuitting: false,
  }
  return { tray, menu, app }
})

vi.mock('electron', () => ({
  Tray: vi.fn(() => mocks.tray),
  Menu: mocks.menu,
  app: mocks.app,
  nativeImage: { createFromPath: vi.fn(() => ({})) },
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
  contextBridge: { exposeInMainWorld: vi.fn() },
}))

import {
  TrayManager,
  type TrayState,
  type TrayTaskState,
  type TrayAccountState,
  type TrayWindowLike,
  type TrayLike,
} from '@electron/modules/system/tray-manager'

/** 构造一个最小可用的窗口 mock；只暴露 TrayManager 用到的方法。 */
function createWindowMock(): TrayWindowLike {
  return {
    on: vi.fn(),
    once: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    hide: vi.fn(),
    restore: vi.fn(),
    isMinimized: vi.fn(() => false),
    isVisible: vi.fn(() => false),
    isDestroyed: vi.fn(() => false),
  } as unknown as TrayWindowLike
}

describe('TrayManager', () => {
  let trayManager: TrayManager
  let window: TrayWindowLike
  let pauseTask: Mock<(taskId: string) => void>
  let resumeTask: Mock<(taskId: string) => void>
  let navigate: Mock<(route: string) => void>

  beforeEach(() => {
    vi.clearAllMocks()
    window = createWindowMock()
    pauseTask = vi.fn<(taskId: string) => void>()
    resumeTask = vi.fn<(taskId: string) => void>()
    navigate = vi.fn<(route: string) => void>()
    trayManager = new TrayManager({
      tray: mocks.tray as unknown as TrayLike,
      window,
      pauseTask,
      resumeTask,
      navigate,
      quitApp: () => mocks.app.quit(),
    })
  })

  const idle: TrayState = { task: null, account: null }
  const activeTask: TrayState = {
    task: {
      taskId: 'task-1',
      totalFiles: 100,
      completedFiles: 45,
      failedFiles: 0,
      downloadedBytes: 3_355_443, // 3.2 MB
      totalBytes: 10_485_760,
      speed: 3_355_443,
      status: 'running',
    } satisfies TrayTaskState,
    account: {
      appleId: 'user@icloud.com',
      displayName: 'User',
    } satisfies TrayAccountState,
  }

  test('idle menu contains open and quit', () => {
    const menu = trayManager.menuFor(idle)
    expect(menu).toContainEqual(expect.objectContaining({ label: '打开 iCloud Sync' }))
    expect(menu).toContainEqual(expect.objectContaining({ label: '退出' }))
  })

  test('active task menu contains pause and current progress', () => {
    const menu = trayManager.menuFor(activeTask)
    expect(menu).toContainEqual(expect.objectContaining({ label: '暂停下载' }))
    // 进度项以"下载进度:"开头
    const progressItem = menu.find((m) => {
      const label = (m as { label?: unknown }).label
      return typeof label === 'string' && label.startsWith('下载进度')
    })
    expect(progressItem).toBeDefined()
  })

  test('pause and resume menu actions target the displayed task', () => {
    const pauseItem = trayManager.menuFor(activeTask).find((item) => item.label === '暂停下载')
    expect(pauseItem?.click).toBeTypeOf('function')
    pauseItem?.click?.(undefined as never, undefined as never, undefined as never)
    expect(pauseTask).toHaveBeenCalledWith('task-1')

    const paused: TrayState = {
      ...activeTask,
      task: { ...activeTask.task!, status: 'paused' },
    }
    const resumeItem = trayManager.menuFor(paused).find((item) => item.label === '继续下载')
    expect(resumeItem?.click).toBeTypeOf('function')
    resumeItem?.click?.(undefined as never, undefined as never, undefined as never)
    expect(resumeTask).toHaveBeenCalledWith('task-1')
  })

  test('active task menu shows current account', () => {
    const menu = trayManager.menuFor(activeTask)
    expect(menu).toContainEqual(
      expect.objectContaining({ label: '当前账号: user@icloud.com' }),
    )
  })

  test('paused task menu contains resume', () => {
    const paused: TrayState = {
      ...activeTask,
      task: { ...activeTask.task!, status: 'paused' },
    }
    const menu = trayManager.menuFor(paused)
    expect(menu).toContainEqual(expect.objectContaining({ label: '继续下载' }))
  })

  test('close preventDefault and hide when not explicitly quitting', () => {
    trayManager.attachCloseBehavior()
    expect(window.on).toHaveBeenCalledWith('close', expect.any(Function))
    const handler = (window.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0] === 'close',
    )?.[1] as ((e: { preventDefault: () => void }) => void) | undefined
    expect(handler).toBeDefined()

    const event = { preventDefault: vi.fn() }
    handler!(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(window.hide).toHaveBeenCalled()
  })

  test('tray click shows and focuses window', () => {
    trayManager.attachTrayClick()
    expect(mocks.tray.on).toHaveBeenCalledWith('click', expect.any(Function))
    const handler = mocks.tray.on.mock.calls.find(
      (c) => c[0] === 'click',
    )?.[1] as (() => void) | undefined
    expect(handler).toBeDefined()

    handler!()
    expect(window.show).toHaveBeenCalled()
    expect(window.focus).toHaveBeenCalled()
  })

  test('quit explicitly stops app', () => {
    trayManager.attachCloseBehavior()
    const closeHandler = (window.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0] === 'close',
    )?.[1] as ((e: { preventDefault: () => void }) => void) | undefined
    expect(closeHandler).toBeDefined()

    trayManager.quit()
    expect(mocks.app.quit).toHaveBeenCalled()

    // 退出标志置位后 close 不再 preventDefault 与 hide
    const event = { preventDefault: vi.fn() }
    closeHandler!(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(window.hide).not.toHaveBeenCalled()
  })

  test('application quit lifecycle allows the window to close', () => {
    trayManager.attachCloseBehavior()
    const closeHandler = (window.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0] === 'close',
    )?.[1] as ((e: { preventDefault: () => void }) => void) | undefined
    expect(closeHandler).toBeDefined()

    trayManager.prepareToQuit()

    const event = { preventDefault: vi.fn() }
    closeHandler!(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(window.hide).not.toHaveBeenCalled()
  })

  test('update builds menu from current state and sets on tray', () => {
    trayManager.update(activeTask)
    expect(mocks.menu.buildFromTemplate).toHaveBeenCalled()
    expect(mocks.tray.setContextMenu).toHaveBeenCalledWith(
      expect.anything(),
    )
  })
})
