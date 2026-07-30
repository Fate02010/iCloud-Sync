/**
 * Notifier：系统通知封装。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §9.3）：
 * - 仅发送文档定义的四种通知：下载完成、下载部分失败、同步完成、token 过期。
 * - 通过 createNotification 工厂注入 Notification 实例，避免直接耦合 Electron
 *   Notification 构造器，便于在 jsdom 中以 mock 注入测试。
 * - 通知点击导航到关联页面（/downloads、/photos、/login）。
 * - send 接收 NotificationPayload 后运行时校验类型，未知类型不发送。
 * - 不记录 token / cookie / 密码；通知 body 仅含 appleId 与文件计数。
 */

/** 已定义的通知类型。 */
export type NotificationType =
  | 'download-complete'
  | 'download-partial-failed'
  | 'sync-complete'
  | 'token-expired'

/**
 * 通知 payload 联合类型；按 type 区分必填字段。
 * - download-complete: 全部成功（failedFiles=0 或未提供）。
 * - download-partial-failed: 部分失败。
 * - sync-complete: 同步完成（newFiles 个新文件）。
 * - token-expired: 令牌过期（appleId 需重新登录）。
 */
export type NotificationPayload =
  | {
      type: 'download-complete'
      completedFiles: number
      failedFiles: number
      targetDir: string
    }
  | {
      type: 'download-partial-failed'
      completedFiles: number
      failedFiles: number
    }
  | { type: 'sync-complete'; newFiles: number }
  | { type: 'token-expired'; appleId: string }

/** 通知实例最小契约；与 Electron Notification 子集一致。 */
export interface NotificationInstance {
  show(): void
  on(event: 'click', listener: () => void): void
}

/** Notifier 构造依赖。 */
export interface NotifierDeps {
  /** 通知工厂；按 title/body 创建可 show 且可监听 click 的实例。 */
  createNotification: (opts: { title: string; body: string }) => NotificationInstance
  /** 通知点击时调用的导航函数。 */
  navigate: (route: string) => void
}

/** 通知标题与点击导航路由的常量映射。 */
const NOTIFICATION_META: Record<
  NotificationType,
  { title: string; route: string }
> = {
  'download-complete': { title: '下载完成', route: '/downloads' },
  'download-partial-failed': {
    title: '下载完成（部分失败）',
    route: '/downloads',
  },
  'sync-complete': { title: '同步完成', route: '/photos' },
  'token-expired': { title: '需要重新登录', route: '/login' },
}

/** 运行时校验是否为已定义的通知类型。 */
function isKnownType(type: string): type is NotificationType {
  return (
    type === 'download-complete' ||
    type === 'download-partial-failed' ||
    type === 'sync-complete' ||
    type === 'token-expired'
  )
}

export class Notifier {
  constructor(private readonly deps: NotifierDeps) {}

  /**
   * 发送通知。
   * - 已知类型：构造 title/body，注册 click 导航后 show。
   * - 未知类型：直接返回不发送（防御式校验，避免外部传入未定义类型）。
   */
  send(payload: NotificationPayload): void {
    const type = payload.type
    if (!isKnownType(type)) return

    const meta = NOTIFICATION_META[type]
    const body = this.buildBody(payload)
    const notification = this.deps.createNotification({
      title: meta.title,
      body,
    })
    notification.on('click', () => {
      this.deps.navigate(meta.route)
    })
    notification.show()
  }

  /** 按 payload.type 构造通知正文；与文档 §9.3 表格一致。 */
  private buildBody(payload: NotificationPayload): string {
    switch (payload.type) {
      case 'download-complete': {
        const target = payload.targetDir
        // targetDir 可能为空（例如事件来源未携带目录），此时省略目录段。
        return target
          ? `已下载 ${payload.completedFiles} 个文件到 ${target}`
          : `已下载 ${payload.completedFiles} 个文件`
      }
      case 'download-partial-failed':
        return `${payload.completedFiles} 个文件下载成功，${payload.failedFiles} 个失败`
      case 'sync-complete':
        return `发现并下载 ${payload.newFiles} 个新文件`
      case 'token-expired':
        return `${payload.appleId} 的登录已过期`
    }
  }
}
