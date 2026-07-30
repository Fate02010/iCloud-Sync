import { describe, test, expect, beforeEach, vi, type Mock } from 'vitest'

/**
 * Notifier 单元测试。
 *
 * 在 jsdom 环境中 Electron Notification 不可用；通过依赖注入传入工厂函数，
 * 使 Notifier 与 Electron 解耦，且测试可断言每条通知的标题/正文与点击导航行为。
 */
import { Notifier, type NotificationPayload } from '@electron/modules/system/notifier'

interface CapturedNotification {
  title: string
  body: string
  show: Mock<() => void>
  on: Mock<(event: 'click', listener: () => void) => void>
}

describe('Notifier', () => {
  let captured: CapturedNotification[]
  let notifications: CapturedNotification[]
  let navigate: Mock<(route: string) => void>
  let notifier: Notifier

  beforeEach(() => {
    vi.clearAllMocks()
    captured = []
    notifications = []
    navigate = vi.fn<(route: string) => void>()
    const factory = (opts: { title: string; body: string }): CapturedNotification => {
      const n: CapturedNotification = {
        title: opts.title,
        body: opts.body,
        show: vi.fn<() => void>(),
        on: vi.fn<(event: 'click', listener: () => void) => void>(),
      }
      notifications.push(n)
      captured.push(n)
      return n
    }
    notifier = new Notifier({ createNotification: factory, navigate })
  })

  test('download complete notification sent on success without failures', () => {
    const payload: NotificationPayload = {
      type: 'download-complete',
      completedFiles: 10,
      failedFiles: 0,
      targetDir: '/downloads/user',
    }
    notifier.send(payload)
    expect(captured).toHaveLength(1)
    expect(captured[0].title).toBe('下载完成')
    expect(captured[0].body).toContain('10')
    expect(captured[0].body).toContain('/downloads/user')
    expect(captured[0].show).toHaveBeenCalled()
  })

  test('partial failure notification sent when some files failed', () => {
    const payload: NotificationPayload = {
      type: 'download-partial-failed',
      completedFiles: 8,
      failedFiles: 2,
    }
    notifier.send(payload)
    expect(captured).toHaveLength(1)
    expect(captured[0].title).toBe('下载完成（部分失败）')
    expect(captured[0].body).toContain('8')
    expect(captured[0].body).toContain('2')
    expect(captured[0].show).toHaveBeenCalled()
  })

  test('sync complete notification sent with new file count', () => {
    const payload: NotificationPayload = {
      type: 'sync-complete',
      newFiles: 25,
    }
    notifier.send(payload)
    expect(captured).toHaveLength(1)
    expect(captured[0].title).toBe('同步完成')
    expect(captured[0].body).toContain('25')
    expect(captured[0].show).toHaveBeenCalled()
  })

  test('token expired notification sent with appleId', () => {
    const payload: NotificationPayload = {
      type: 'token-expired',
      appleId: 'user@icloud.com',
    }
    notifier.send(payload)
    expect(captured).toHaveLength(1)
    expect(captured[0].title).toBe('需要重新登录')
    expect(captured[0].body).toContain('user@icloud.com')
    expect(captured[0].show).toHaveBeenCalled()
  })

  test('notification click navigates to associated page', () => {
    const routes: Array<{ payload: NotificationPayload; route: string }> = [
      {
        payload: {
          type: 'download-complete',
          completedFiles: 5,
          failedFiles: 0,
          targetDir: '/dl',
        },
        route: '/downloads',
      },
      {
        payload: {
          type: 'download-partial-failed',
          completedFiles: 3,
          failedFiles: 1,
        },
        route: '/downloads',
      },
      {
        payload: { type: 'sync-complete', newFiles: 7 },
        route: '/photos',
      },
      {
        payload: { type: 'token-expired', appleId: 'a@icloud.com' },
        route: '/login',
      },
    ]

    for (const { payload, route } of routes) {
      notifier.send(payload)
    }

    expect(notifications).toHaveLength(4)
    for (let i = 0; i < routes.length; i++) {
      const n = notifications[i]
      expect(n.on).toHaveBeenCalledWith('click', expect.any(Function))
      const clickHandler = n.on.mock.calls[0]?.[1] as (() => void) | undefined
      expect(clickHandler).toBeDefined()
      clickHandler!()
      expect(navigate).toHaveBeenCalledWith(routes[i].route)
    }
  })

  test('does not send undefined notification type', () => {
    // 模拟运行时收到未知 type；通过 as 强制绕过编译期检查
    notifier.send({ type: 'unknown' } as unknown as NotificationPayload)
    expect(captured).toHaveLength(0)
    expect(navigate).not.toHaveBeenCalled()
  })
})
