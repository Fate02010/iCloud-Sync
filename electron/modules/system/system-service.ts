/**
 * SystemService：封装与操作系统相关的副作用（目录选择对话框、磁盘空间查询、写入权限校验）。
 *
 * 设计要点：
 * - 所有外部依赖（dialog、fs）通过构造参数注入，便于测试替换。
 * - 不直接抛业务错误码；由调用方（IPC handler）将底层错误映射到共享 error type。
 * - 不记录任何敏感信息；路径字符串本身可能包含用户名，日志由调用方控制。
 */

import { dialog, type BrowserWindow } from 'electron'
import { accessSync, constants } from 'node:fs'
import { stat, statfs } from 'node:fs/promises'
import type { DiskSpaceInfo } from '@shared/ipc-types'

/** statfs 返回的最小契约；仅暴露磁盘空间计算所需字段。 */
export interface StatFsResult {
  bsize: number
  blocks: number
  bfree: number
}

export interface FileStatResult {
  dev: number
}

/** 目录选择对话框返回值；与 Electron OpenDialogReturnValue 结构一致。 */
export interface OpenDialogResult {
  canceled: boolean
  filePaths: string[]
}

/** 目录选择对话框参数；properties 限定为 openDirectory 子集。 */
export interface DirectoryDialogOptions {
  properties: Array<'openDirectory'>
}

export interface SystemServiceOptions {
  /** 自定义目录选择对话框实现；默认委托 Electron dialog.showOpenDialog。 */
  showDialog?: (
    window: BrowserWindow | null,
    options: DirectoryDialogOptions,
  ) => Promise<OpenDialogResult>
  /** 自定义 statfs 实现；默认委托 node:fs/promises statfs。 */
  statFs?: (path: string) => Promise<StatFsResult>
  /** 自定义写入权限校验；默认使用 fs.accessSync(path, W_OK)。 */
  canWrite?: (path: string) => void
  /** 自定义文件系统身份查询；直接备份以设备号识别外接卷。 */
  stat?: (path: string) => Promise<FileStatResult>
}

export class SystemService {
  private readonly showDialogFn: NonNullable<SystemServiceOptions['showDialog']>
  private readonly statFsFn: NonNullable<SystemServiceOptions['statFs']>
  private readonly canWriteFn: NonNullable<SystemServiceOptions['canWrite']>
  private readonly statFn: NonNullable<SystemServiceOptions['stat']>
  private window: BrowserWindow | null = null

  constructor(options: SystemServiceOptions = {}) {
    this.showDialogFn = options.showDialog ?? defaultShowDialog
    this.statFsFn = options.statFs ?? defaultStatFs
    this.canWriteFn = options.canWrite ?? defaultCanWrite
    this.statFn = options.stat ?? defaultStat
  }

  /** 设置父窗口，用于后续对话框的模态显示。 */
  setWindow(window: BrowserWindow | null): void {
    this.window = window
  }

  /** 打开目录选择对话框；用户取消时返回 null。 */
  async selectDirectory(): Promise<string | null> {
    const result = await this.showDialogFn(this.window, {
      properties: ['openDirectory'],
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  }

  /** 查询指定路径所在分区的磁盘空间信息。 */
  async getDiskSpace(path: string): Promise<DiskSpaceInfo> {
    const stats = await this.statFsFn(path)
    const total = stats.bsize * stats.blocks
    const free = stats.bsize * stats.bfree
    return { total, free, used: total - free }
  }

  /** 返回当前目录所在文件系统的稳定设备标识，供外接盘断开保护使用。 */
  async getVolumeIdentity(path: string): Promise<string> {
    const result = await this.statFn(path)
    return String(result.dev)
  }

  /**
   * 校验路径可写；不可写时抛出 NodeJS.ErrnoException（含 code 字段）。
   * 调用方根据 err.code 映射到 download:permission_denied 或 download:dir_unavailable。
   */
  assertWritable(path: string): void {
    this.canWriteFn(path)
  }
}

async function defaultShowDialog(
  window: BrowserWindow | null,
  options: DirectoryDialogOptions,
): Promise<OpenDialogResult> {
  // Electron 的 showOpenDialog 有两个重载：带 window 与不带 window。
  if (window) {
    return dialog.showOpenDialog(window, options)
  }
  return dialog.showOpenDialog(options)
}

async function defaultStatFs(path: string): Promise<StatFsResult> {
  const stats = await statfs(path)
  return { bsize: stats.bsize, blocks: stats.blocks, bfree: stats.bfree }
}

function defaultCanWrite(path: string): void {
  accessSync(path, constants.W_OK)
}

async function defaultStat(path: string): Promise<FileStatResult> {
  const result = await stat(path)
  return { dev: result.dev }
}
