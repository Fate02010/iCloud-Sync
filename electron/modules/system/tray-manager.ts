/**
 * TrayManager：托盘菜单、窗口隐藏与退出生命周期。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §9）：
 * - 通过 TrayWindowLike / TrayLike 最小切片暴露依赖，避免直接耦合 Electron
 *   具体 API，便于在 jsdom 中以 mock 注入测试。
 * - menuFor 返回 MenuItemConstructorOptions[]，调用方（update）通过
 *   Menu.buildFromTemplate 转换为可设置的上下文菜单。
 * - 窗口 close 在非显式退出时 preventDefault 并 hide，使应用驻留托盘；
 *   quit() 设置 isQuitting 标志后调用 app.quit，让 close 不再拦截。
 * - 托盘点击恢复并聚焦窗口（restore -> show -> focus）。
 * - 不记录 token / cookie / 密码；菜单中仅展示 appleId 与进度计数。
 */

import { Menu, type MenuItemConstructorOptions } from 'electron'

/** 托盘任务状态切片：来源自 DownloadProgress + status。 */
export interface TrayTaskState {
  taskId: string
  totalFiles: number
  completedFiles: number
  failedFiles: number
  downloadedBytes: number
  totalBytes: number
  /** 当前下载速率（字节/秒）。 */
  speed: number
  /** 任务状态：running 显示"暂停"，paused 显示"继续"。 */
  status: 'running' | 'paused'
}

/** 当前账号信息切片：仅用于托盘菜单展示。 */
export interface TrayAccountState {
  appleId: string
  displayName: string
}

/** 托盘菜单所需的完整状态。 */
export interface TrayState {
  task: TrayTaskState | null
  account: TrayAccountState | null
}

/** TrayManager 依赖的窗口最小契约；与 Electron BrowserWindow 子集一致。 */
export interface TrayWindowLike {
  on(event: 'close', listener: (e: { preventDefault(): void }) => void): void
  once(event: string, listener: (...args: unknown[]) => void): void
  show(): void
  focus(): void
  hide(): void
  restore(): void
  isMinimized(): boolean
  isVisible(): boolean
  isDestroyed(): boolean
}

/** TrayManager 依赖的托盘最小契约；与 Electron Tray 子集一致。 */
export interface TrayLike {
  setContextMenu(menu: unknown): void
  on(event: 'click', listener: () => void): void
  destroy(): void
  setToolTip(toolTip: string): void
  setImage(image: unknown): void
}

/** TrayManager 构造依赖；以接口形式约束，便于测试注入 mock。 */
export interface TrayManagerDeps {
  tray: TrayLike
  window: TrayWindowLike
  /** 暂停当前下载任务。 */
  pauseTask: (taskId: string) => void
  /** 继续当前下载任务。 */
  resumeTask: (taskId: string) => void
  /** 通知渲染进程导航到指定路由。 */
  navigate: (route: string) => void
  /** 退出应用；通常为 app.quit。 */
  quitApp: () => void
}

const ROUTE_DOWNLOADS = '/downloads'

/** 将字节/秒格式化为人类可读速率字符串。 */
function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 B/s'
  if (bytesPerSecond >= 1024 * 1024) {
    return `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`
  }
  if (bytesPerSecond >= 1024) {
    return `${(bytesPerSecond / 1024).toFixed(1)} KB/s`
  }
  return `${Math.round(bytesPerSecond)} B/s`
}

export class TrayManager {
  private isQuitting = false

  constructor(private readonly deps: TrayManagerDeps) {}

  /**
   * 根据当前状态构造托盘菜单模板。
   * - 始终包含"打开 iCloud Sync"和"退出"。
   * - 有任务时显示进度行与"暂停下载"/"继续下载"。
   * - 有账号时显示"当前账号: {appleId}"。
   */
  menuFor(state: TrayState): MenuItemConstructorOptions[] {
    const items: MenuItemConstructorOptions[] = []

    items.push({
      label: '打开 iCloud Sync',
      click: () => this.showWindow(),
    })

    items.push({ type: 'separator' })

    if (state.task) {
      const task = state.task
      items.push({
        label: `下载进度: ${task.completedFiles}/${task.totalFiles} (${formatSpeed(task.speed)})`,
        click: () => this.deps.navigate(ROUTE_DOWNLOADS),
      })

      if (task.status === 'running') {
        items.push({ label: '暂停下载', click: () => this.deps.pauseTask(task.taskId) })
      } else {
        items.push({ label: '继续下载', click: () => this.deps.resumeTask(task.taskId) })
      }

      items.push({ type: 'separator' })
    }

    if (state.account) {
      items.push({ label: `当前账号: ${state.account.appleId}` })
      items.push({ type: 'separator' })
    }

    items.push({ label: '退出', click: () => this.quit() })

    return items
  }

  /** 用当前状态重建托盘上下文菜单。 */
  update(state: TrayState): void {
    const menu = Menu.buildFromTemplate(this.menuFor(state))
    this.deps.tray.setContextMenu(menu)
  }

  /**
   * 注册窗口 close 事件：非显式退出时 preventDefault 并 hide，
   * 使窗口驻留托盘而非退出应用。quit() 调用后会绕过此拦截。
   */
  attachCloseBehavior(): void {
    this.deps.window.on('close', (e) => {
      if (!this.isQuitting) {
        e.preventDefault()
        this.deps.window.hide()
      }
    })
  }

  /** 注册托盘点击：恢复、显示并聚焦主窗口。 */
  attachTrayClick(): void {
    this.deps.tray.on('click', () => {
      this.showWindow()
    })
  }

  /**
   * 显式退出应用：设置 isQuitting 标志后调用 quitApp，
   * 使后续 close 事件不再 preventDefault。
   */
  quit(): void {
    this.prepareToQuit()
    this.deps.quitApp()
  }

  /** 应用退出生命周期已开始时允许窗口正常关闭。 */
  prepareToQuit(): void {
    this.isQuitting = true
  }

  /** 恢复、显示并聚焦主窗口；窗口已销毁时跳过。 */
  private showWindow(): void {
    const w = this.deps.window
    if (w.isDestroyed()) return
    if (w.isMinimized()) w.restore()
    if (!w.isVisible()) w.show()
    w.focus()
  }
}
