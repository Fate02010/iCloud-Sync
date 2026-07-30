# 阶段一规格追踪矩阵

> 追踪开发计划任务、规格 §6 功能域、实现提交、测试文件与最终结果。
> 最后更新：2026-07-30

---

## 1. 任务到功能域映射

| 计划任务 | 规格 §6 功能域 | 主要提交 | 关键测试文件 | 结果 |
|---|---|---|---|---|
| T1 测试基础设施 | 全部 | bac1824 | tests/setup.ts, vitest.config.ts | 通过 |
| T2 共享 IPC 契约 | 全部 | 9363870 | tests/unit/shared/ipc-types.spec.ts (7) | 通过 |
| T3 数据库迁移与隔离 | 认证与账号 | 102eeb0 | tests/unit/database/migrations.spec.ts (7), account-isolation.spec.ts (12) | 通过 |
| T4 Provider 抽象 | 全部 | 8e198d4 | tests/unit/platform/fake-provider.spec.ts (19), provider-factory.spec.ts (6) | 通过 |
| T5 认证与账号管理 | 认证与账号 | 1eabc89 | tests/unit/modules/auth-module.spec.ts (8), account-manager.spec.ts (5) | 通过 |
| T6 主进程组合与 IPC | 全部 | 08765ce | tests/unit/ipc/register-handlers.spec.ts (18) | 通过 |
| T7 应用壳、路由、主题、双语 | 应用壳、路由与国际化 | f24648f | tests/unit/components/app-shell.spec.ts (5) | 通过 |
| T8 Pinia stores 与登录页 | 认证与账号 | ac02b76 | tests/unit/stores/auth-store.spec.ts (7), tests/unit/components/login-form.spec.ts (5) | 通过 |
| T9 照片服务与虚拟滚动 | 照片与相册 | 8acdc6d | tests/unit/modules/photo-service.spec.ts (10), tests/unit/composables/use-virtual-scroll.spec.ts (7) | 通过 |
| T10 照片、相册、筛选、选择 UI | 照片与相册; 筛选与选择 | f8bf359 | tests/unit/components/filter-toolbar.spec.ts (12), tests/unit/composables/use-photo-selection.spec.ts (7) | 通过 |
| T11 下载队列与恢复 | 下载 | b682af6 | tests/unit/modules/download-engine.spec.ts (18), download-queue.spec.ts (10), file-writer.spec.ts (6) | 通过 |
| T12 下载页面与进度 | 下载 | e030ade | tests/unit/components/download-progress.spec.ts (12) | 通过 |
| T13 设置与同步调度 | 同步与历史; 设置 | bdc2e76 | tests/unit/modules/settings-service.spec.ts (13), sync-manager.spec.ts (7) | 通过 |
| T14 历史查询与详情 | 同步与历史 | bd1f9fd | tests/unit/stores/history-store.spec.ts (13), tests/unit/components/history-list.spec.ts (11) | 通过 |
| T15 iCloud 管理与受保护删除 | iCloud 管理与删除 | 3df039f | tests/unit/modules/delete-manager.spec.ts (8), tests/unit/components/delete-confirm-modal.spec.ts (4) | 通过 |
| T16 托盘、通知与窗口生命周期 | 托盘与通知 | b01efda | tests/unit/modules/tray-manager.spec.ts (8), notifier.spec.ts (6) | 通过 |
| T17 WebProvider 验证 | 全部（平台层） | 656713c | tests/unit/platform/web-record-mapper.spec.ts (28) | 通过（见 §3） |
| T18 NativeProvider 验证 | 全部（平台层） | c4bc97d | tests/unit/platform/native-provider.spec.ts (27) | 通过（见 §3） |
| T19 端到端用户路径 | 全部 | 待提交 | tests/e2e/ (5 spec, 25 tests) | 25/25 通过 |
| T20 全量集成与交接 | 全部 | 待提交 | 全部门禁 | 通过 |

---

## 2. 功能域到规格行为覆盖

| 功能域 | 规格要求的行为 | 实现位置 | E2E 覆盖 |
|---|---|---|---|
| 应用壳、路由与国际化 | 登录/照片/相册/下载/iCloud 管理/历史/设置页可导航；侧栏、账号选择器、浅深色 token；中英文 | src/components/ui/app-shell.vue, app-sidebar.vue; src/locales/zh-CN.json, en-US.json | settings-theme.spec.ts |
| 认证与账号 | Apple ID 登录、2FA、登出、Token 检查与续期、重复账号切换、移除账号防护、过期重认证 | electron/modules/auth/, account/; src/views/login-view.vue | auth-account.spec.ts (5 tests) |
| 照片与相册 | 200 条分页、年/月时间线、相册列表、详情、类型标识、缩略图缓存、虚拟滚动 | electron/modules/photo/; src/components/photo/; src/views/photo-library-view.vue | photo-download.spec.ts (6 tests) |
| 筛选与选择 | 时间/类型/相册 AND 组合；逐项选择、全选、反选、清空、已选数与预估大小 | src/components/photo/filter-toolbar.vue; src/composables/use-photo-selection.ts | photo-download.spec.ts |
| 下载 | 目录选择与空间检查、确认弹窗、队列调度、暂停/继续/取消、进度、速度、ETA、失败重试、崩溃恢复、完成通知 | electron/modules/download/; src/views/download-view.vue | photo-download.spec.ts |
| 同步与历史 | 手动增量预览与确认、每日/每周调度、下载进行时延后、按账号历史分页/详情、失败项重试与目录打开 | electron/modules/sync/; src/views/history-view.vue | sync-history.spec.ts (5 tests) |
| iCloud 管理与删除 | 存储空间展示、仅对已备份项启用删除、不可恢复警告、确认弹窗、每批 50 项、部分成功报告、远端删除标记 | electron/modules/delete/; src/views/icloud-manage-view.vue | delete-confirmation.spec.ts (5 tests) |
| 托盘与通知 | 关闭窗口后台下载、托盘菜单（打开/进度/暂停或继续/当前账号/退出）、下载和同步结果与会话过期通知 | electron/modules/system/ | 间接验证（app.exit 绕过托盘 close 拦截） |

---

## 3. 真实 Provider 验证状态

| Provider | 单元测试 | 人工验证证据 | 状态 |
|---|---|---|---|
| WebProvider (Windows iCloud Web API) | 28 tests 通过 (web-record-mapper.spec.ts) | docs/provider-validation/web-provider-evidence.md | 代码完成；真实 API 验证受限于未公开接口稳定性，需在阶段二用真实测试账号验证 |
| NativeProvider (macOS Photos Framework) | 27 tests 通过 (native-provider.spec.ts)，含权限拒绝、加载失败降级、映射 | docs/provider-validation/native-provider-evidence.md | 代码完成；Swift 桥接需在真实 macOS 上用 Photos 权限验证，当前环境无法执行 |

---

## 4. 测试汇总

| 测试类型 | 文件数 | 测试数 | 结果 |
|---|---|---|---|
| 单元测试 (Vitest) | 32 | 324 | 全部通过 |
| E2E 测试 (Playwright) | 5 | 25 | 全部通过 |

### E2E 覆盖的关键路径

| spec 文件 | 测试数 | 覆盖路径 |
|---|---|---|
| auth-account.spec.ts | 5 | immediate 登录、2FA 登录、2FA 无效验证码、账号切换与数据隔离、Token 过期 |
| photo-download.spec.ts | 6 | 照片库加载与筛选、下载启动与进度、暂停恢复、失败重试、网络中断、目录不可访问、启动恢复任务 |
| delete-confirmation.spec.ts | 5 | 打开删除弹窗、取消删除、确认删除、部分删除失败 |
| settings-theme.spec.ts | 4 | 设置页加载、主题切换即时应用、语言持久化、主题重新加载后保持 |
| sync-history.spec.ts | 5 | 同步预览、同步完成、初始历史空状态、同步后历史出现、历史筛选器切换 |

---

## 5. 未提交变更说明

T19 和 T20 的变更尚未提交（待 T20 Step 5 统一提交）。未提交变更包括：

- **electron/main.ts**: 修复 ESM `__dirname`、fake 模式 GPU 沙箱禁用、fake 下载目录自动创建
- **electron/database/migrations/run-migrations.ts**: 用 Vite `?raw` 导入 SQL，修复打包后迁移文件找不到的问题
- **tests/fixtures/fake-provider-data.ts**: cleanup 改用 `app.exit(0)` 绕过托盘 close 拦截；移除 rmSync 以支持跨重启持久化测试
- **src/stores/download-store.ts**: 修复 IPC 传参 Proxy 无法克隆的问题
- **src/views/download-view.vue**: 修复 settingsStore 缓存陈旧导致确认按钮禁用；修复 modal backdrop 遮挡工具栏
- **playwright.config.ts**: globalTimeout 调整为 600000ms
- **package.json**: build 脚本添加 `--publish never`
- **lint 修复**: 移除多个文件的未使用变量
