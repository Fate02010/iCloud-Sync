# iCloud Sync 全量开发 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完成 v0.1–v0.8 的 iCloud Sync 应用实现，满足全量交付规格并交接给 Codex 阶段二审查。

**Architecture:** Electron 主进程承载业务、SQLite 与平台 Provider；preload 只暴露类型化白名单 IPC；Vue/Pinia 渲染进程实现原型对应 UI。业务只依赖 `ICloudProvider`，测试使用可注入 fake provider，真实 Apple Provider 在人工授权环境验证。

**Tech Stack:** Vue 3、TypeScript strict、Electron、Vite、Pinia、vue-router、vue-i18n、better-sqlite3、Vitest、Vue Test Utils、Playwright、electron-builder、Swift+napi-rs（macOS Provider）。

## Global Constraints

- 三份 `docs/*.md` 设计文档是功能与接口权威来源；`docs/ui-prototype/*.html` 仅约束视觉和交互呈现。
- 仅支持 `zh-CN`、`en-US`；仅支持 `light`、`dark`、`system` 主题。
- 密码不落盘、不写日志；Token/cookie 只能通过 `safeStorage`/系统钥匙串存放；任何 Apple HTTPS 请求均保持 TLS 验证。
- 业务逻辑不使用 `any`；每个账号相关数据库操作都必须带 `account_id` 边界。
- 先测试失败，再最小实现，再运行通过；每项任务单独 Conventional Commit；不得暂存不属于该任务的文件。
- 不把 fake provider 或原型演示数据的成功当作真实 iCloud Provider 的成功。

## 并行模型与依赖图

最多同时启动三个 agent。只有同一并行组的任务可同时进行；组内任务不得修改同一文件。任何阻断测试、接口差异、凭证安全疑问都必须记录在任务提交说明中，停止相关任务而不是猜测。

| 并行组 | 可同时执行 | 前置条件 | 合并顺序 |
|---|---|---|---|
| G0 | T1 | 无 | T1 |
| G1 | T2 | T1 | T2 |
| G2 | T3, T4, T7 | T2 | 可并行；T3/T4/T7 分别独占数据、平台、渲染文件 |
| G3 | T5 | T3、T4 | T5 |
| G4 | T6, T8 | T5、T7 | 可并行；T6 只修改主进程，T8 只修改认证/账号 UI |
| G5 | T9, T11 | T6、T3、T4、T5 | 可并行；T9 是浏览数据层，T11 是下载核心 |
| G6 | T10, T13 | T9、T11 | 可并行；T10 是浏览 UI，T13 是设置/同步 |
| G7 | T12, T15 | T10、T11、T13 | 可并行；T12 是下载 UI，T15 是删除流 |
| G8 | T14, T16 | T12、T13、T15 | 可并行；T14 是历史 UI，T16 是系统集成 |
| G9 | T17 | T4、T5 | T17 |
| G10 | T18, T19 | T17、T8、T10、T12、T13、T14、T15、T16 | 可并行；T18 是 macOS Provider，T19 是 fake-provider E2E |
| G11 | T20 | T18、T19 | T20 |

## Task 1: 固化可复现基线与测试设施

**Files:**
- Modify: `package.json`, `vite.config.ts`, `tsconfig.json`, `electron/main.ts`, `src/env.d.ts`
- Create: `vitest.config.ts`, `playwright.config.ts`, `tests/setup.ts`, `tests/unit/smoke.spec.ts`

**Produces:** 可运行的 `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm test:e2e` 命令；Electron 安全窗口配置的基线。

- [ ] **Step 1: 写环境和窗口安全的失败测试**

```ts
import { expect, test } from 'vitest'

test('test environment is configured', () => {
  expect(import.meta.env).toBeDefined()
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/smoke.spec.ts`

Expected: FAIL，原因是 Vitest 配置或测试环境尚未建立。

- [ ] **Step 3: 建立最小测试配置并校正依赖**

安装缺失的运行时依赖 `better-sqlite3` 与其类型；添加 jsdom Vitest 环境、`@`/`@shared`/`@electron` alias 和 Playwright 桌面测试配置。确认 `BrowserWindow.webPreferences` 保持 `contextIsolation: true`、`nodeIntegration: false`；不引入 `remote`。

- [ ] **Step 4: 验证基线**

Run: `pnpm typecheck && pnpm lint && pnpm test -- tests/unit/smoke.spec.ts`

Expected: 三个命令退出码为 0。

- [ ] **Step 5: 提交**

```bash
git add package.json pnpm-lock.yaml vite.config.ts tsconfig.json electron/main.ts src/env.d.ts vitest.config.ts playwright.config.ts tests/setup.ts tests/unit/smoke.spec.ts
git commit -m "chore: establish test infrastructure"
```

## Task 2: 冻结共享领域类型与 IPC 契约

**Files:**
- Modify: `shared/ipc-types.ts`, `shared/photo-types.ts`, `shared/constants.ts`, `electron/preload.ts`, `src/env.d.ts`
- Create: `tests/unit/shared/ipc-types.spec.ts`

**Consumes:** T1 aliases 与 Vitest。

**Produces:** 文档 §5.3 对应的 `ElectronAPI`、事件订阅类型、所有领域 model、可移除事件订阅函数；渲染进程全局 `window.electronAPI` 和 `window.electronEvents` 声明。

- [ ] **Step 1: 写契约形状测试**

```ts
import { expect, test } from 'vitest'
import { IPC_CHANNELS } from '@shared/constants'

test('IPC channels have no duplicates', () => {
  expect(new Set(Object.values(IPC_CHANNELS)).size).toBe(Object.values(IPC_CHANNELS).length)
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm test -- tests/unit/shared/ipc-types.spec.ts`

Expected: FAIL，原因是 `IPC_CHANNELS` 尚不存在。

- [ ] **Step 3: 用详细设计统一类型**

移除当前骨架与详细设计不一致的字段和状态值；定义 `AuthResult`、`AccountInfo`、`AccountSettings`、照片/相册分页、下载/同步/删除/历史类型及严格 channel union。`electronEvents.on` 返回解除监听的函数，且只接受 `MainToRendererEvents` key。preload 只调用列出的 channel。

- [ ] **Step 4: 验证**

Run: `pnpm typecheck && pnpm test -- tests/unit/shared/ipc-types.spec.ts`

Expected: 通过，且无 `any` 或字符串散落的 IPC channel。

- [ ] **Step 5: 提交**

```bash
git add shared electron/preload.ts src/env.d.ts tests/unit/shared/ipc-types.spec.ts
git commit -m "feat: define shared IPC contracts"
```

## Task 3: 数据库迁移、连接与账号隔离仓库

**Files:**
- Modify: `electron/database/connection.ts`, `electron/database/migrations/001-initial.sql`, `electron/database/repositories/account-repo.ts`, `electron/database/repositories/photo-index-repo.ts`, `electron/database/repositories/download-history-repo.ts`
- Create: `electron/database/migrations/run-migrations.ts`, `electron/database/repositories/album-repo.ts`, `electron/database/repositories/settings-repo.ts`, `tests/unit/database/migrations.spec.ts`, `tests/unit/database/account-isolation.spec.ts`

**Consumes:** T1、T2 shared models。

**Produces:** 事务迁移、全部七张 schema 表和索引、只接受明确 `accountId` 的仓库 API。

- [ ] **Step 1: 写隔离和迁移失败测试**

```ts
test('photo queries never return another account data', () => {
  repo.upsertPhoto(accountA, photoA)
  repo.upsertPhoto(accountB, photoB)
  expect(repo.list(accountA, page)).toEqual(expect.objectContaining({ items: [expect.objectContaining({ remoteId: 'A' })] }))
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/database/migrations.spec.ts tests/unit/database/account-isolation.spec.ts`

Expected: FAIL，因为 connection 和 repositories 未实现。

- [ ] **Step 3: 实现事务迁移与仓库**

使用应用数据目录数据库；在 `global_settings` 记录单调 `schema_version`；每项未执行迁移放进 SQLite transaction。实现文档 §13.1 schema 和 §13.2 索引。`photo_index` 用 `(account_id, remote_id)` upsert；列表、详情、相册、任务、任务项与设置 API 始终接收 `accountId`。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/database/migrations.spec.ts tests/unit/database/account-isolation.spec.ts`

Expected: 覆盖首次迁移、重复运行、事务回滚和两个账号互不可见。

- [ ] **Step 5: 提交**

```bash
git add electron/database tests/unit/database
git commit -m "feat: add isolated SQLite data layer"
```

## Task 4: Provider 抽象、fake provider 与工厂

**Files:**
- Modify: `electron/platform/icloud-provider.ts`, `electron/platform/native-provider.ts`, `electron/platform/web-provider.ts`
- Create: `electron/platform/provider-factory.ts`, `electron/platform/fake-provider.ts`, `tests/unit/platform/provider-factory.spec.ts`, `tests/unit/platform/fake-provider.spec.ts`

**Consumes:** T2 contracts。

**Produces:** 所有业务模块可注入的 `ICloudProvider`；确定性 fake provider；macOS 原生失败降级到 web 的工厂选择。

- [ ] **Step 1: 写工厂与 fake 行为失败测试**

```ts
test('darwin falls back to WebProvider when native construction fails', () => {
  expect(factory.create('darwin')).toBeInstanceOf(WebProvider)
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/platform/provider-factory.spec.ts tests/unit/platform/fake-provider.spec.ts`

Expected: FAIL，因为 factory 与实现不存在。

- [ ] **Step 3: 实现接口与无凭证 fake**

接口覆盖认证、2FA、列表、相册、缩略图、原始文件流、删除、存储和会话。fake provider 仅从测试 fixture 读取，支持注入认证、网络、下载和部分删除失败；不含真实 endpoint、cookie 或 Apple ID。factory 在 `darwin` 加载 NativeProvider，加载异常记录不含敏感信息的 warning 后返回 WebProvider；`win32` 返回 WebProvider。

- [ ] **Step 4: 验证**

Run: `pnpm typecheck && pnpm test -- tests/unit/platform/provider-factory.spec.ts tests/unit/platform/fake-provider.spec.ts`

Expected: 所有平台分支与 fake 错误分支通过。

- [ ] **Step 5: 提交**

```bash
git add electron/platform tests/unit/platform
git commit -m "feat: add iCloud provider abstraction"
```

## Task 5: 安全凭证封装、认证与账号管理

**Files:**
- Modify: `electron/utils/keychain.ts`, `electron/modules/auth/auth-module.ts`, `electron/modules/auth/auth-types.ts`, `electron/modules/account/account-manager.ts`, `electron/modules/account/account-types.ts`
- Create: `tests/unit/modules/auth-module.spec.ts`, `tests/unit/modules/account-manager.spec.ts`

**Consumes:** T2、T3、T4。

**Produces:** 登录/2FA/锁定/续期、Token 存取、账号添加/切换/移除和后台任务防护。

- [ ] **Step 1: 写认证与账号生命周期失败测试**

```ts
test('third invalid 2FA code locks authentication for five minutes', async () => {
  await expect(submitInvalidCodeThreeTimes()).resolves.toMatchObject({ status: 'locked' })
})

test('remove rejects an account with a running download', async () => {
  await expect(manager.removeAccount(accountId)).rejects.toMatchObject({ code: 'account:has_running_tasks' })
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/modules/auth-module.spec.ts tests/unit/modules/account-manager.spec.ts`

Expected: FAIL，原因是模块未实现。

- [ ] **Step 3: 实现安全状态机**

keychain key 使用 `icloud-sync:{appleId}`；仅加密 token/session。`AuthModule` 按文档状态机处理 `needs_2fa`、三次失败、五分钟 lock、五分钟会话检查和不足 30 分钟续期。`AccountManager` 在成功认证后创建账户和默认设置；重复账户切换现有账户；切换保留其他账户任务；移除先检查任务、删除 token、保留索引与历史。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/modules/auth-module.spec.ts tests/unit/modules/account-manager.spec.ts`

Expected: token 未出现在 logger spy；全部状态和隔离断言通过。

- [ ] **Step 5: 提交**

```bash
git add electron/utils electron/modules/auth electron/modules/account tests/unit/modules
git commit -m "feat: implement secure authentication and accounts"
```

## Task 6: 主进程组合、IPC handlers 与系统文件服务

**Files:**
- Modify: `electron/ipc/register-handlers.ts`, `electron/ipc/handlers/auth-handlers.ts`, `electron/ipc/handlers/photo-handlers.ts`, `electron/ipc/handlers/download-handlers.ts`, `electron/ipc/handlers/sync-handlers.ts`, `electron/main.ts`
- Create: `electron/ipc/handlers/account-handlers.ts`, `electron/ipc/handlers/delete-handlers.ts`, `electron/ipc/handlers/settings-handlers.ts`, `electron/ipc/handlers/history-handlers.ts`, `electron/ipc/handlers/system-handlers.ts`, `electron/modules/system/system-service.ts`, `tests/unit/ipc/register-handlers.spec.ts`

**Consumes:** T2、T3、T5。

**Produces:** handler composition root、目录选择与磁盘空间 API、参数校验、错误到共享 error type 的映射。

- [ ] **Step 1: 写非法 IPC 请求失败测试**

```ts
test('download start rejects an empty file selection', async () => {
  await expect(invoke('download:start', [], '/tmp')).rejects.toMatchObject({ code: 'download:invalid_request' })
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/ipc/register-handlers.spec.ts`

Expected: FAIL，因为 handlers 未注册。

- [ ] **Step 3: 注册契约全部通道**

主进程在 app ready 后创建 database、provider factory、modules 并只注册一次 handlers。每个 handler 校验 string、分页正整数、并发范围 1–5 和当前账户存在性。`system:select-directory` 使用 Electron dialog；磁盘空间和路径访问失败映射到 `download:dir_unavailable` 或 `download:permission_denied`。事件发送使用 T2 的 channel union。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/ipc/register-handlers.spec.ts && pnpm typecheck`

Expected: 所有契约 channel 仅注册一次，非法参数被拒绝。

- [ ] **Step 5: 提交**

```bash
git add electron/ipc electron/modules/system electron/main.ts tests/unit/ipc
git commit -m "feat: register validated IPC handlers"
```

## Task 7: 基础 UI 壳、路由、主题与双语资源

**Files:**
- Modify: `src/App.vue`, `src/main.ts`, `src/router/index.ts`, `src/assets/styles/variables.css`, `src/assets/styles/reset.css`, `src/assets/styles/transitions.css`, `src/locales/zh-CN.json`, `src/locales/en-US.json`
- Create: `src/components/ui/app-shell.vue`, `src/components/ui/app-sidebar.vue`, `src/components/ui/app-button.vue`, `src/components/ui/app-modal.vue`, `tests/unit/components/app-shell.spec.ts`

**Consumes:** T1、T2。

**Produces:** prototype 对应布局 token、受保护路由骨架、全局主题和完整中英文 key。

- [ ] **Step 1: 写主题与导航失败测试**

```ts
test('shell exposes the seven document-defined routes', () => {
  expect(wrapper.text()).toContain('Photos')
  expect(wrapper.text()).toContain('Settings')
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/components/app-shell.spec.ts`

Expected: FAIL，因为 shell 不存在。

- [ ] **Step 3: 实现视觉基线**

用原型中的侧栏宽度、磨砂表面、圆角、状态栏与空状态建立 CSS 变量；仅 `data-theme=light|dark`，`system` 监听 `prefers-color-scheme`。路由包含 login、photos、albums、downloads、icloud、history、settings；未认证访问业务页重定向 login。所有新增可见文本写入两个 locale JSON，键名为 `{module}.{component}.{semantic}`。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/components/app-shell.spec.ts && pnpm typecheck`

Expected: route、主题和中英文回退均通过。

- [ ] **Step 5: 提交**

```bash
git add src/App.vue src/main.ts src/router src/assets src/locales src/components/ui tests/unit/components/app-shell.spec.ts
git commit -m "feat: build application shell and localization"
```

## Task 8: Pinia stores、账号选择器与登录页面

**Files:**
- Modify: `src/stores/auth-store.ts`, `src/stores/account-store.ts`, `src/views/login-view.vue`
- Create: `src/components/auth/login-form.vue`, `src/components/auth/two-factor-input.vue`, `src/components/account/account-switcher.vue`, `tests/unit/stores/auth-store.spec.ts`, `tests/unit/components/login-form.spec.ts`

**Consumes:** T2、T5、T7。

**Produces:** 登录/2FA UI 状态、账号下拉和切换后的业务数据 reload trigger。

- [ ] **Step 1: 写 2FA 及切换状态失败测试**

```ts
test('needs_2fa result changes the login form to six-code mode', async () => {
  await store.login('a@icloud.com', 'password')
  expect(store.status).toBe('waiting_2fa')
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/stores/auth-store.spec.ts tests/unit/components/login-form.spec.ts`

Expected: FAIL，原因是 stores/components 空实现。

- [ ] **Step 3: 实现认证界面**

表单校验 Apple ID 非空和密码非空；显示主进程返回的错误、剩余次数和锁定时间；2FA 使用六格输入并支持粘贴；记住登录传递为明确 option。账号选择器显示 active、offline、token_expired，支持添加、切换与移除确认。不要在 store 或组件记录密码。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/stores/auth-store.spec.ts tests/unit/components/login-form.spec.ts`

Expected: 登录、2FA、锁定、过期、切换与移除拦截状态通过。

- [ ] **Step 5: 提交**

```bash
git add src/stores/auth-store.ts src/stores/account-store.ts src/views/login-view.vue src/components/auth src/components/account tests/unit/stores/auth-store.spec.ts tests/unit/components/login-form.spec.ts
git commit -m "feat: add authentication and account UI"
```

## Task 9: 照片服务、缩略图缓存与虚拟滚动

**Files:**
- Modify: `electron/modules/photo/photo-service.ts`, `electron/modules/photo/photo-types.ts`, `src/composables/use-virtual-scroll.ts`, `src/stores/photo-store.ts`
- Create: `electron/utils/thumbnail-cache.ts`, `tests/unit/modules/photo-service.spec.ts`, `tests/unit/composables/use-virtual-scroll.spec.ts`

**Consumes:** T3、T4、T6。

**Produces:** 200 条分页、按账号索引 refresh、缩略图 LRU 缓存、动态行高可视窗口和预取阈值。

- [ ] **Step 1: 写分页和可视窗口失败测试**

```ts
test('loads page 2 with exactly the requested account boundary', async () => {
  await service.getPhotoList(accountId, { page: 2, pageSize: 200 })
  expect(repo.list).toHaveBeenCalledWith(accountId, expect.objectContaining({ page: 2 }))
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/modules/photo-service.spec.ts tests/unit/composables/use-virtual-scroll.spec.ts`

Expected: FAIL，因为 service 和 composable 未实现。

- [ ] **Step 3: 实现浏览数据层**

索引为空或刷新时从 provider upsert；每页 200；缩略图 key 包含 account ID 和 photo ID，命中返回 data URL，未命中拉取后写缓存。虚拟滚动仅渲染可视行加上下两行，接近底部 50 条请求下一页；切换账号或筛选时清空错误的数据与 selection。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/modules/photo-service.spec.ts tests/unit/composables/use-virtual-scroll.spec.ts`

Expected: 缓存命中、分页、账号切换和窗口计算通过。

- [ ] **Step 5: 提交**

```bash
git add electron/modules/photo electron/utils/thumbnail-cache.ts src/composables/use-virtual-scroll.ts src/stores/photo-store.ts tests/unit/modules/photo-service.spec.ts tests/unit/composables/use-virtual-scroll.spec.ts
git commit -m "feat: implement photo browsing data layer"
```

## Task 10: 照片、相册、筛选和选择 UI

**Files:**
- Modify: `src/views/photo-library-view.vue`, `src/views/album-view.vue`, `src/composables/use-photo-selection.ts`
- Create: `src/components/photo/photo-grid.vue`, `src/components/photo/photo-card.vue`, `src/components/photo/photo-detail.vue`, `src/components/photo/virtual-scroller.vue`, `src/components/photo/filter-toolbar.vue`, `tests/unit/composables/use-photo-selection.spec.ts`, `tests/unit/components/filter-toolbar.spec.ts`

**Consumes:** T7、T8、T9。

**Produces:** 时间线/相册页、条件 AND 筛选、选择栏、详情、视频标识和下载入口。

- [ ] **Step 1: 写选择与筛选失败测试**

```ts
test('invertSelection selects only currently unselected filtered IDs', () => {
  selection.selectAll(['a'])
  selection.invertSelection(['a', 'b'])
  expect([...selection.selectedIds.value]).toEqual(['b'])
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/composables/use-photo-selection.spec.ts tests/unit/components/filter-toolbar.spec.ts`

Expected: FAIL，因为 composable 和 toolbar 未实现。

- [ ] **Step 3: 实现原型对应交互**

筛选组合为日期范围、年月、照片/视频、相册的 AND；应用后回到首屏。时间线按年/月分组，卡片展示缩略图、视频时长、下载状态；详情显示文件名、时间、大小、分辨率、相册与本地路径。选择状态使用 `Set<string>`，支持逐项、全选、反选、清空和由当前 photo metadata 计算的字节总量。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/composables/use-photo-selection.spec.ts tests/unit/components/filter-toolbar.spec.ts`

Expected: 选择、估算大小、筛选重置和无选择时禁用下载通过。

- [ ] **Step 5: 提交**

```bash
git add src/views/photo-library-view.vue src/views/album-view.vue src/composables/use-photo-selection.ts src/components/photo tests/unit/composables/use-photo-selection.spec.ts tests/unit/components/filter-toolbar.spec.ts
git commit -m "feat: add photo browsing and selection UI"
```

## Task 11: 下载队列、文件写入与任务恢复

**Files:**
- Modify: `electron/modules/download/download-engine.ts`, `electron/modules/download/download-queue.ts`, `electron/modules/download/download-types.ts`, `electron/utils/logger.ts`
- Create: `electron/modules/download/file-writer.ts`, `electron/modules/download/progress-tracker.ts`, `tests/unit/modules/download-queue.spec.ts`, `tests/unit/modules/download-engine.spec.ts`, `tests/unit/modules/file-writer.spec.ts`

**Consumes:** T3、T4、T5。

**Produces:** 1–5 worker FIFO queue、500ms 节流进度、三次指数退避、暂停/恢复/取消、冲突处理和 crash recovery。

- [ ] **Step 1: 写下载状态机失败测试**

```ts
test('pausing stops new work but does not cancel a running stream', async () => {
  await engine.pause(taskId)
  expect(queue.take()).toBeUndefined()
  expect(activeStream.destroyed).toBe(false)
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/modules/download-queue.spec.ts tests/unit/modules/download-engine.spec.ts tests/unit/modules/file-writer.spec.ts`

Expected: FAIL，因为下载模块未实现。

- [ ] **Step 3: 实现下载核心**

创建任务前检查目录可写和可用空间；目录为 `{target}/{appleId}/{YYYY}/{MM}`。创建任务和 items 后启动默认三 worker（设置范围 1–5）。失败指数退避并最多三次；任务暂停只停止新任务，恢复重新投递 pending；启动时恢复 running/paused 任务并依据已有文件大小判定完成。文件存在时计算 SHA-256：同 hash 跳过，不同 hash 使用序号后缀。所有进度持久化并最多每 500ms IPC 一次；logger 不记录 token、cookie、密码或完整 Apple API header。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/modules/download-queue.spec.ts tests/unit/modules/download-engine.spec.ts tests/unit/modules/file-writer.spec.ts`

Expected: 并发限制、暂停、三次重试、磁盘错误、重名、恢复与节流通过。

- [ ] **Step 5: 提交**

```bash
git add electron/modules/download electron/utils/logger.ts tests/unit/modules/download-queue.spec.ts tests/unit/modules/download-engine.spec.ts tests/unit/modules/file-writer.spec.ts
git commit -m "feat: implement resilient download engine"
```

## Task 12: 下载页面、确认流与进度事件

**Files:**
- Modify: `src/stores/download-store.ts`, `src/views/download-view.vue`
- Create: `src/components/download/download-progress.vue`, `src/components/download/download-confirm-modal.vue`, `src/components/download/failed-list.vue`, `tests/unit/stores/download-store.spec.ts`, `tests/unit/components/download-progress.spec.ts`

**Consumes:** T2、T7、T10、T11。

**Produces:** 下载确认、实时总进度/速度/ETA、暂停恢复取消、失败重试和恢复提示 UI。

- [ ] **Step 1: 写下载事件失败测试**

```ts
test('progress event updates speed and ETA for its task only', () => {
  store.onProgress(progressForTaskA)
  expect(store.tasks[taskA].eta).toBe(progressForTaskA.eta)
  expect(store.tasks[taskB]).toBeUndefined()
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/stores/download-store.spec.ts tests/unit/components/download-progress.spec.ts`

Expected: FAIL，因为 store 与组件未实现。

- [ ] **Step 3: 实现下载 UI**

从选择 composable 接收 IDs 与估算大小；目标目录为空时调用 `system.selectDirectory`；确认弹窗展示文件数、大小、目录。监听并在 unmount 移除 `download:progress|complete|error`；失败列表展示文件、错误与重试次数；恢复任务显示用户选择继续的提示。空状态、任务状态和按钮与 `downloads.html` 信息层级一致。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/stores/download-store.spec.ts tests/unit/components/download-progress.spec.ts`

Expected: 单任务事件隔离、确认前不启动、暂停/恢复/取消/重试动作通过。

- [ ] **Step 5: 提交**

```bash
git add src/stores/download-store.ts src/views/download-view.vue src/components/download tests/unit/stores/download-store.spec.ts tests/unit/components/download-progress.spec.ts
git commit -m "feat: add download management interface"
```

## Task 13: 设置存储、主题语言与同步调度

**Files:**
- Modify: `electron/modules/sync/sync-manager.ts`, `electron/modules/sync/sync-types.ts`, `src/stores/settings-store.ts`, `src/stores/sync-store.ts`, `src/views/settings-view.vue`
- Create: `electron/modules/settings/settings-service.ts`, `tests/unit/modules/sync-manager.spec.ts`, `tests/unit/modules/settings-service.spec.ts`, `tests/unit/stores/settings-store.spec.ts`

**Consumes:** T3、T6、T7、T11。

**Produces:** 每账号下载目录/并发/频率设置，全局主题/语言，手动/每日/每周同步调度与预览确认。

- [ ] **Step 1: 写预览和延后调度失败测试**

```ts
test('daily sync waits for active download completion', async () => {
  await manager.runScheduled(accountId)
  expect(downloadEngine.createTask).not.toHaveBeenCalled()
  expect(manager.nextSyncAt(accountId)).toBeDefined()
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/modules/sync-manager.spec.ts tests/unit/modules/settings-service.spec.ts tests/unit/stores/settings-store.spec.ts`

Expected: FAIL，因为 services/stores 未实现。

- [ ] **Step 3: 实现设置和同步**

严格校验并发 1–5、频率 manual/daily/weekly；下载设置按 account ID 保存，主题/语言写 global settings 并立即应用。同步取远端列表，比对该账户 `downloaded=1` remote IDs，先返回最多 20 项和总字节预览；确认后 upsert 索引并调用 DownloadEngine。定时触发遇到下载任务时登记待执行；无新增时发送完整事件但不打扰用户。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/modules/sync-manager.spec.ts tests/unit/modules/settings-service.spec.ts tests/unit/stores/settings-store.spec.ts`

Expected: 差异、零新增、确认、延后与设置隔离通过。

- [ ] **Step 5: 提交**

```bash
git add electron/modules/sync electron/modules/settings src/stores/settings-store.ts src/stores/sync-store.ts src/views/settings-view.vue tests/unit/modules/sync-manager.spec.ts tests/unit/modules/settings-service.spec.ts tests/unit/stores/settings-store.spec.ts
git commit -m "feat: add settings and incremental sync"
```

## Task 14: 历史查询与任务详情页面

**Files:**
- Modify: `src/views/history-view.vue`
- Create: `src/stores/history-store.ts`, `src/components/history/history-list.vue`, `src/components/history/history-detail.vue`, `tests/unit/stores/history-store.spec.ts`, `tests/unit/components/history-list.spec.ts`

**Consumes:** T2、T3、T12。

**Produces:** 按账户、状态、分页的历史任务和任务项详情、失败重试与打开目录入口。

- [ ] **Step 1: 写历史隔离失败测试**

```ts
test('changing account clears old history before loading the new account', async () => {
  await store.loadForAccount(accountB)
  expect(store.items.every((item) => item.accountId === accountB)).toBe(true)
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/stores/history-store.spec.ts tests/unit/components/history-list.spec.ts`

Expected: FAIL，因为 history store/components 不存在。

- [ ] **Step 3: 实现页面和 store**

调用 `history:list` 与 `history:detail`，展示 completed、failed、partial、cancelled 筛选、汇总、时间线行和可展开详情。重试只调用该任务 `download.retryFailed`；打开目录通过新增受校验系统 IPC，禁止渲染进程自行打开路径。加载和账号切换均清除旧列表避免闪现跨账号记录。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/stores/history-store.spec.ts tests/unit/components/history-list.spec.ts`

Expected: 分页、状态筛选、详情、账号切换与失败重试通过。

- [ ] **Step 5: 提交**

```bash
git add src/views/history-view.vue src/stores/history-store.ts src/components/history tests/unit/stores/history-store.spec.ts tests/unit/components/history-list.spec.ts
git commit -m "feat: add download history interface"
```

## Task 15: iCloud 管理与受保护删除流

**Files:**
- Modify: `electron/modules/delete/delete-manager.ts`, `electron/modules/delete/delete-types.ts`, `src/views/icloud-manage-view.vue`, `src/stores/photo-store.ts`
- Create: `src/components/photo/delete-confirm-modal.vue`, `tests/unit/modules/delete-manager.spec.ts`, `tests/unit/components/delete-confirm-modal.spec.ts`

**Consumes:** T3、T4、T6、T10。

**Produces:** 存储用量、仅已备份照片可删、二次确认、50 项批处理、部分失败结果。

- [ ] **Step 1: 写危险操作失败测试**

```ts
test('delete manager rejects a photo that is not locally downloaded', async () => {
  await expect(manager.deletePhotos(accountId, [notBackedUpId])).rejects.toMatchObject({ code: 'delete:not_backed_up' })
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/modules/delete-manager.spec.ts tests/unit/components/delete-confirm-modal.spec.ts`

Expected: FAIL，因为删除模块与确认 UI 未实现。

- [ ] **Step 3: 实现删除保护**

列表显示 `system.getStorageInfo`；禁用未下载项删除。确认窗必须显示数量、“不可恢复”和“本地副本不受影响”，取消不发 IPC。DeleteManager 按 50 分批调用 provider，成功项设置 `remote_deleted=1`，失败项保留且汇总；完成后刷新 storage info 和当前列表。不能提供无确认的删除入口。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/modules/delete-manager.spec.ts tests/unit/components/delete-confirm-modal.spec.ts`

Expected: 未备份拒绝、取消零调用、50 项切分、部分失败和列表更新通过。

- [ ] **Step 5: 提交**

```bash
git add electron/modules/delete src/views/icloud-manage-view.vue src/stores/photo-store.ts src/components/photo/delete-confirm-modal.vue tests/unit/modules/delete-manager.spec.ts tests/unit/components/delete-confirm-modal.spec.ts
git commit -m "feat: add protected iCloud deletion"
```

## Task 16: 托盘、通知与窗口生命周期

**Files:**
- Modify: `electron/main.ts`
- Create: `electron/modules/system/tray-manager.ts`, `electron/modules/system/notifier.ts`, `tests/unit/modules/tray-manager.spec.ts`, `tests/unit/modules/notifier.spec.ts`

**Consumes:** T6、T11、T13。

**Produces:** 关闭窗口转托盘、任务期间后台运行、托盘菜单、下载/同步/会话过期通知。

- [ ] **Step 1: 写托盘菜单失败测试**

```ts
test('active task menu contains pause and current progress', () => {
  expect(tray.menuFor(activeTask)).toContainEqual(expect.objectContaining({ label: '暂停下载' }))
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/modules/tray-manager.spec.ts tests/unit/modules/notifier.spec.ts`

Expected: FAIL，因为 tray/notifier 不存在。

- [ ] **Step 3: 实现系统集成**

窗口 close 在非显式退出时 `preventDefault` 并 hide；托盘点击显示/聚焦窗口。菜单包含打开、活动任务进度、暂停或继续、当前账号和退出；退出明确停止应用。Notifier 只发送文档定义的下载完成/部分失败、同步完成和 token 过期；通知点击导航到关联页面。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/modules/tray-manager.spec.ts tests/unit/modules/notifier.spec.ts`

Expected: idle/active menu、close/hide、通知内容和点击目标通过。

- [ ] **Step 5: 提交**

```bash
git add electron/main.ts electron/modules/system tests/unit/modules/tray-manager.spec.ts tests/unit/modules/notifier.spec.ts
git commit -m "feat: add tray and notification lifecycle"
```

## Task 17: WebProvider 技术验证与实现

**Files:**
- Modify: `electron/platform/web-provider.ts`
- Create: `electron/platform/web-client.ts`, `electron/platform/web-record-mapper.ts`, `tests/unit/platform/web-record-mapper.spec.ts`, `docs/provider-validation/web-provider-evidence.md`

**Consumes:** T4、T5。

**Produces:** 严格 TLS WebProvider、记录映射测试与不含敏感信息的人工验证证据。

- [ ] **Step 1: 写 record mapper 失败测试**

```ts
test('maps a CloudKit asset record to PhotoMetadata', () => {
  expect(mapAssetRecord(fixture)).toMatchObject({ remoteId: 'asset-1', fileType: 'photo' })
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/platform/web-record-mapper.spec.ts`

Expected: FAIL，因为 mapper 不存在。

- [ ] **Step 3: 实现并完成受控人工验证**

从当前 Apple 官方资料确认认证与服务能力后再实现；HTTP client 不允许关闭证书验证，响应错误映射到共享错误码，session 只交给 keychain。使用经授权测试账号手工验证登录/2FA、单页列表、缩略图、单原图下载和 storage 查询；证据文档仅记录日期、操作、成功/失败、错误码和脱敏结果。不要执行删除。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/platform/web-record-mapper.spec.ts && pnpm typecheck`

Expected: fixture 映射通过；人工证据包含五项非破坏检查或明确阻断原因。

- [ ] **Step 5: 提交**

```bash
git add electron/platform/web-provider.ts electron/platform/web-client.ts electron/platform/web-record-mapper.ts tests/unit/platform/web-record-mapper.spec.ts docs/provider-validation/web-provider-evidence.md
git commit -m "feat: implement verified web provider"
```

## Task 18: NativeProvider 与 macOS 原生模块验证

**Files:**
- Modify: `electron/platform/native-provider.ts`, `electron/platform/provider-factory.ts`
- Create: `native/Cargo.toml`, `native/src/lib.rs`, `native/swift/Package.swift`, `native/swift/Sources/PhotosFramework.swift`, `native/swift/Sources/CloudKitBridge.swift`, `tests/unit/platform/native-provider.spec.ts`, `docs/provider-validation/native-provider-evidence.md`

**Consumes:** T4、T17。

**Produces:** NativeProvider binding、macOS 权限错误映射、降级行为和受控验证记录。

- [ ] **Step 1: 写降级与权限失败测试**

```ts
test('missing Photos permission returns system permission error', async () => {
  await expect(provider.getPhotoList(accountId, page)).rejects.toMatchObject({ code: 'system:permission_denied' })
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test -- tests/unit/platform/native-provider.spec.ts`

Expected: FAIL，因为 native binding 不存在。

- [ ] **Step 3: 实现最小安全桥接**

Swift 只暴露文档指定的照片/相册/缩略图/原图/删除/存储方法；Rust napi-rs 只做类型安全桥接。Provider 将原生对象转为 T2 shared models，不把 Swift 对象泄露到业务层。无权限返回 `system:permission_denied`；addon 加载失败必须由 factory 降级 WebProvider。

- [ ] **Step 4: 验证**

Run: `pnpm test -- tests/unit/platform/native-provider.spec.ts && pnpm typecheck`

Expected: mock addon 权限、映射、加载失败降级通过；人工证据说明 macOS 权限/单页列表/缩略图/下载/storage 结论。

- [ ] **Step 5: 提交**

```bash
git add electron/platform/native-provider.ts electron/platform/provider-factory.ts native tests/unit/platform/native-provider.spec.ts docs/provider-validation/native-provider-evidence.md
git commit -m "feat: add macOS native provider"
```

## Task 19: 端到端用户路径与错误路径

**Files:**
- Create: `tests/e2e/auth-account.spec.ts`, `tests/e2e/photo-download.spec.ts`, `tests/e2e/sync-history.spec.ts`, `tests/e2e/delete-confirmation.spec.ts`, `tests/e2e/settings-theme.spec.ts`, `tests/fixtures/fake-provider-data.ts`
- Modify: `playwright.config.ts`, `electron/main.ts`

**Consumes:** T8、T10、T12、T13、T14、T15、T16；通过受控启动选项注入 T4 fake provider。

**Produces:** 不使用真实凭证的关键路径 E2E 套件。

- [ ] **Step 1: 写第一个登录到照片库 E2E 并确认失败**

```ts
test('user signs in through 2FA and sees the photo timeline', async ({ page }) => {
  await page.getByLabel('Apple ID').fill('tester@example.invalid')
  await page.getByRole('button', { name: '登录' }).click()
  await expect(page.getByText('双重认证')).toBeVisible()
})
```

- [ ] **Step 2: 运行失败测试**

Run: `pnpm test:e2e -- tests/e2e/auth-account.spec.ts`

Expected: 在完整实现前 FAIL。

- [ ] **Step 3: 完成五条受控路径**

覆盖：2FA 后账户切换且数据隔离；筛选选择后下载确认、进度、暂停恢复和失败重试；同步预览确认和历史记录；删除取消与确认后的部分失败；主题/语言持久化。再加入网络中断、磁盘满、目录不可访问、Token 过期、启动恢复任务 fixture 分支。测试环境显式启用 fake provider，生产构建不可启用。

- [ ] **Step 4: 验证**

Run: `pnpm test:e2e`

Expected: 全部关键路径和异常路径通过，输出不包含密码/token/cookie。

- [ ] **Step 5: 提交**

```bash
git add tests/e2e tests/fixtures playwright.config.ts electron/main.ts
git commit -m "test: cover critical user workflows"
```

## Task 20: 全量集成、构建与阶段一交接包

**Files:**
- Modify: `README.md`, `docs/provider-validation/web-provider-evidence.md`, `docs/provider-validation/native-provider-evidence.md`
- Create: `docs/handoffs/stage-one-implementation-report.md`, `docs/handoffs/stage-one-traceability.md`

**Consumes:** T1–T19。

**Produces:** 可审查提交链、规格追踪矩阵、命令输出、已知风险和交给 Codex 阶段二的明确范围。

- [ ] **Step 1: 创建规格追踪失败检查**

```bash
rg -n '认证|多账号|照片|下载|同步|删除|历史|托盘|主题|国际化' docs/handoffs/stage-one-traceability.md
```

Expected: 在创建追踪矩阵前命令失败或无匹配。

- [ ] **Step 2: 运行完整质量门禁**

Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e && pnpm build`

Expected: 每条命令退出码为 0；如果真实 Provider 任一验证被阻断，记录阻断而不伪造通过。

- [ ] **Step 3: 编写交接包**

`stage-one-traceability.md` 按本计划任务、规格 §6 功能域、实现提交、测试文件和结果逐项映射。`stage-one-implementation-report.md` 必须列出最终 commit、变更文件、五条 E2E 结果、两个 Provider 验证状态、未解决阻断项、复现命令和 Codex 应审查的高风险模块。README 只更新实际已验证的运行方式。

- [ ] **Step 4: 重新运行门禁并记录原始摘要**

Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e && pnpm build`

Expected: 将各命令退出码、测试数量与构建产物写入交接报告。

- [ ] **Step 5: 提交并交接**

```bash
git add README.md docs/handoffs docs/provider-validation
git commit -m "docs: hand off completed implementation for review"
```

停止实施。不要在此计划中执行代码审查、验收结论或生产发布；将仓库、报告和全部提交交给 `2026-07-30-codex-review-acceptance.md`。
