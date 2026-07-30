# iCloud Sync Codex 审查与验收 Implementation Plan

> **For agentic workers:** This plan is reserved for Codex after the stage-one development workplan is complete. Do not run it in parallel with implementation. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 独立审查阶段一提交，验证安全、契约、功能与打包质量，复现并定位缺陷，输出可追溯验收结论。

**Architecture:** 本计划不实现新产品范围。Codex 以 `2026-07-30-full-product-delivery-design.md` 为验收基准，以阶段一交接报告和真实 Provider 验证记录为证据入口；先静态审查和自动化检查，再做 fake-provider 集成与人工授权的真实 Provider 验证。

**Tech Stack:** Git、pnpm、TypeScript、ESLint、Vitest、Playwright、Electron、SQLite、electron-builder、macOS 原生构建工具。

## Global Constraints

- 仅在阶段一完整提交、`docs/handoffs/stage-one-implementation-report.md` 和追踪矩阵存在后启动。
- 不接受“代码看起来正确”或 mock 成功作为验收证据；每项结论对应新鲜命令输出、测试或受控人工记录。
- 不记录、复制或提交真实密码、Token、cookie、完整 Apple ID、请求 header 或原始 Apple 响应。
- 不关闭 TLS 验证，不用生产 Apple 账号跑自动化，不执行真实远端删除，除非用户在当时明确授权一个隔离测试账号与目标。
- 发现缺陷时先写可失败的复现测试；只做满足规格的最小修复，并重新运行受影响和全量门禁。

## Task 1: 审查输入完整性与干净工作树

**Files:**
- Read: `docs/superpowers/specs/2026-07-30-full-product-delivery-design.md`, `docs/handoffs/stage-one-implementation-report.md`, `docs/handoffs/stage-one-traceability.md`
- Create: `docs/handoffs/codex-review-log.md`

- [ ] **Step 1: 检查交接物和提交范围**

Run: `git status --short && git log --oneline --decorate -30 && test -f docs/handoffs/stage-one-implementation-report.md && test -f docs/handoffs/stage-one-traceability.md`

Expected: 工作树无未说明修改；两份交接文档存在。

- [ ] **Step 2: 对比规格追踪矩阵**

逐条核对规格 §6 的应用壳、认证账号、浏览、筛选、下载、同步历史、删除、托盘通知是否映射到至少一个提交和测试。把缺失项写为 `BLOCKED`，不推断已完成。

- [ ] **Step 3: 记录审查范围**

在 review log 写入基线 commit、阶段一报告声称的检查结果、真实 Provider 状态、未跟踪文件及本计划启动时间。不得修改实现代码。

## Task 2: 共享契约、IPC 与 Electron 隔离审查

**Files:**
- Read: `shared/ipc-types.ts`, `shared/constants.ts`, `electron/preload.ts`, `electron/ipc/**`, `electron/main.ts`, `src/env.d.ts`
- Create: `tests/unit/review/ipc-security.spec.ts`

- [ ] **Step 1: 静态搜索高风险模式**

Run: `rg -n "nodeIntegration\s*:\s*true|contextIsolation\s*:\s*false|\bremote\b|ipcRenderer\.send\(|contextBridge\.exposeInMainWorld|ipcMain\.(handle|on)" electron src shared`

Expected: 仅存在白名单 `contextBridge` 和已定义契约的 handler；不出现 `remote`、启用 Node integration 或绕过 preload 的调用。

- [ ] **Step 2: 写违反白名单的失败测试**

```ts
test('preload does not expose arbitrary IPC invocation', () => {
  expect(Object.keys(window.electronAPI)).toEqual([
    'auth', 'account', 'photo', 'download', 'sync', 'delete', 'system', 'settings', 'history',
  ])
})
```

- [ ] **Step 3: 运行并审查**

Run: `pnpm test -- tests/unit/review/ipc-security.spec.ts && pnpm typecheck`

Expected: API 无任意 invoke/send 暴露；事件 on/off 可解除且 channel 属于共享 union。

- [ ] **Step 4: 缺陷处理规则**

若发现新增未声明 channel、缺少参数校验或 renderer 可访问 Node，先在 review log 记录位置与影响，新增复现测试，再提交最小修复并重复本任务命令。

## Task 3: 凭证、TLS、日志与 Provider 风险审查

**Files:**
- Read: `electron/utils/keychain.ts`, `electron/utils/logger.ts`, `electron/platform/**`, `docs/provider-validation/*.md`
- Create: `tests/unit/review/credential-safety.spec.ts`

- [ ] **Step 1: 搜索秘密和不安全网络配置**

Run: `rg -n -i "password|token|cookie|authorization|rejectUnauthorized|NODE_TLS_REJECT_UNAUTHORIZED|safeStorage|console\.(log|debug)" electron src shared tests`

Expected: 密码不持久化或记录；持久化会话只经 keychain；没有禁用 TLS 的配置。

- [ ] **Step 2: 写日志脱敏失败测试**

```ts
test('logger redacts token and password fields', () => {
  expect(redact({ password: 'secret', token: 'token-value' })).toEqual({ password: '[REDACTED]', token: '[REDACTED]' })
})
```

- [ ] **Step 3: 运行证据检查**

Run: `pnpm test -- tests/unit/review/credential-safety.spec.ts && rg -n "登录|2FA|列表|缩略图|下载|storage|阻断" docs/provider-validation`

Expected: 日志安全测试通过；两个 Provider 证据文件仅含脱敏结论，并清楚标出每项人工验证状态。

- [ ] **Step 4: 判定**

缺少真实 Provider 证据、TLS 绕过、凭证日志或未经授权的真实删除均为阻断项。fake provider 测试仍可通过，但不得让 Provider 功能标为验收完成。

## Task 4: SQLite 迁移、数据隔离与恢复审查

**Files:**
- Read: `electron/database/**`, `electron/modules/account/**`, `electron/modules/download/**`, `electron/modules/sync/**`
- Create: `tests/integration/review/database-isolation.spec.ts`, `tests/integration/review/migration-recovery.spec.ts`

- [ ] **Step 1: 写双账号隔离复现测试**

```ts
test('account B cannot read, update, delete, or sync account A rows', () => {
  const before = fixtures.forAccount('A')
  exerciseAccountBOperations()
  expect(readAllFor('A')).toEqual(before)
})
```

- [ ] **Step 2: 写迁移失败回滚测试**

```ts
test('failed migration leaves schema version and existing rows unchanged', () => {
  expect(() => runMigration(failingMigration)).toThrow()
  expect(currentVersion()).toBe(previousVersion)
})
```

- [ ] **Step 3: 运行集成测试**

Run: `pnpm test -- tests/integration/review/database-isolation.spec.ts tests/integration/review/migration-recovery.spec.ts`

Expected: 所有 account scoped repository 方法、schema 索引、事务与下载恢复查询通过。

- [ ] **Step 4: 缺陷处理规则**

任何无 `account_id` 限定的业务查询、跨账户缓存键或删除操作均为安全阻断。新增最小复现测试，修复后运行 T4 和所有 repository/module 测试。

## Task 5: 认证、账号与会话状态机验收

**Files:**
- Read: `electron/modules/auth/**`, `electron/modules/account/**`, `src/stores/auth-store.ts`, `src/stores/account-store.ts`, `src/components/auth/**`, `src/components/account/**`
- Create: `tests/integration/review/auth-account-flow.spec.ts`

- [ ] **Step 1: 定义状态转移测试**

```ts
test.each([
  ['not_authenticated', 'login', 'waiting_2fa'],
  ['waiting_2fa', 'valid-code', 'authenticated'],
  ['waiting_2fa', 'third-invalid-code', 'locked'],
  ['authenticated', 'expired-session', 'token_expired'],
])('%s + %s -> %s', async (from, event, to) => {
  expect(await transition(from, event)).toBe(to)
})
```

- [ ] **Step 2: 运行验证**

Run: `pnpm test -- tests/integration/review/auth-account-flow.spec.ts`

Expected: 2FA 三次锁定五分钟、重复账户切换、运行任务禁止移除、token 过期重新认证和后台任务保留均通过。

- [ ] **Step 3: 人工 UI 检查**

用 fake provider 启动应用，逐项核对 login 原型的错误、2FA、返回、成功转场和账户选择器状态；记录截图路径或 Playwright trace，不输入真实密码。

## Task 6: 浏览、筛选、虚拟滚动与原型一致性验收

**Files:**
- Read: `src/views/photo-library-view.vue`, `src/views/album-view.vue`, `src/components/photo/**`, `src/composables/**`, `src/stores/photo-store.ts`
- Create: `tests/e2e/review/photo-browsing.spec.ts`

- [ ] **Step 1: 写 10 万条数据可视窗口测试**

```ts
test('virtual grid renders only visible rows plus two-row buffers', () => {
  mountWithPhotos(100_000)
  expect(renderedRowCount()).toBeLessThanOrEqual(visibleRows() + 4)
})
```

- [ ] **Step 2: 运行测试**

Run: `pnpm test -- tests/e2e/review/photo-browsing.spec.ts`

Expected: 分页 200、底部前 50 条预取、按账户缓存、AND 筛选、选择/全选/反选/清空和估算字节通过。

- [ ] **Step 3: 视觉对照**

对比 `main.html` 和 `albums.html`：侧栏、账户下拉、时间筛选、视频标识、选择栏、状态栏、空状态、浅深色 token。只记录文档定义范围内的视觉/交互差异；原型未纳入范围的控件不作为缺陷。

## Task 7: 下载引擎故障注入验收

**Files:**
- Read: `electron/modules/download/**`, `src/stores/download-store.ts`, `src/components/download/**`, `src/views/download-view.vue`
- Create: `tests/integration/review/download-failure-matrix.spec.ts`

- [ ] **Step 1: 写故障矩阵**

```ts
test.each([
  ['disk-full', 'paused', 'download:disk_full'],
  ['directory-detached', 'paused', 'download:dir_unavailable'],
  ['stream-stall', 'running', 'download:stalled'],
  ['three-network-failures', 'completed', 'failed-item'],
])('%s produces %s and %s', async (fault, taskState, signal) => {
  expect(await runWithFault(fault)).toMatchObject({ status: taskState, signal })
})
```

- [ ] **Step 2: 运行矩阵和恢复测试**

Run: `pnpm test -- tests/integration/review/download-failure-matrix.spec.ts`

Expected: 并发 1–5、默认 3、500ms 进度节流、暂停不中断当前流、恢复、取消、三次重试、hash 去重和编号冲突通过。

- [ ] **Step 3: 复核持久化结果**

对每个 fault 检查 `download_tasks` 和 `download_items` 状态、retry count、错误码、已下载字节与 photo index 本地路径；不得有跨账号目录写入或以失败标为完成。

## Task 8: 同步、历史、设置与通知验收

**Files:**
- Read: `electron/modules/sync/**`, `electron/modules/settings/**`, `electron/modules/system/**`, `src/stores/sync-store.ts`, `src/stores/settings-store.ts`, `src/stores/history-store.ts`, `src/views/{settings,history}-view.vue`
- Create: `tests/integration/review/sync-settings-history.spec.ts`

- [ ] **Step 1: 写同步差异和调度测试**

```ts
test('sync previews only remote IDs not downloaded by current account', async () => {
  expect(await sync.preview(accountA)).toMatchObject({ newCount: 2 })
  expect(downloadEngine.createTask).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: 运行测试**

Run: `pnpm test -- tests/integration/review/sync-settings-history.spec.ts`

Expected: 零新增、确认后复用下载、下载期间延后 daily/weekly、按账户历史分页、失败重试、全局主题语言与按账户下载设置通过。

- [ ] **Step 3: 通知和托盘检查**

在 fake 下载运行时确认 close 只隐藏窗口、托盘菜单反映进度且能暂停/恢复、完成/部分失败/同步/token 过期通知导航到正确页面。明确退出才终止应用。

## Task 9: 删除安全验收

**Files:**
- Read: `electron/modules/delete/**`, `src/views/icloud-manage-view.vue`, `src/components/photo/delete-confirm-modal.vue`
- Create: `tests/integration/review/delete-safety.spec.ts`

- [ ] **Step 1: 写取消与批量测试**

```ts
test('cancelling confirmation sends no delete IPC call', async () => {
  await modal.cancel()
  expect(deleteApi.execute).not.toHaveBeenCalled()
})

test('101 items are sent in batches of 50, 50, and 1', async () => {
  await manager.deletePhotos(accountId, ids(101))
  expect(provider.deletePhotos).toHaveBeenCalledTimes(3)
})
```

- [ ] **Step 2: 运行安全测试**

Run: `pnpm test -- tests/integration/review/delete-safety.spec.ts`

Expected: 未备份项不可删、取消零副作用、二次确认文本完整、批大小 50、部分失败保留失败项、成功项只设置 remote_deleted 且不删本地文件。

- [ ] **Step 3: 真实 Provider 边界**

只审查已有的非破坏验证证据。真实远端删除没有当时的用户明确授权，不得执行；将此项记录为“功能逻辑已 fake-provider 验收，真实破坏操作待授权验证”。

## Task 10: 全量质量门禁、打包与验收报告

**Files:**
- Create: `docs/handoffs/codex-acceptance-report.md`, `docs/handoffs/codex-defect-register.md`
- Modify: 必要时仅修改由复现测试证明的最小缺陷文件与关联测试。

- [ ] **Step 1: 运行全量自动化检查**

Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e && pnpm build`

Expected: 每个命令退出码 0；记录每条命令的原始摘要、测试数、耗时和构建产物。

- [ ] **Step 2: 检查打包配置**

Run: `pnpm exec electron-builder --dir`

Expected: 当前平台的 unpacked 应用生成成功，包含主进程、preload、renderer、必要数据库/原生模块配置，且不包含测试 fixture、凭证或开发期 fake-provider 启动开关。

- [ ] **Step 3: 创建缺陷登记与结论**

每条缺陷包含严重度、规格条款、复现命令、预期/实际、根因、修复提交和回归测试。验收报告逐项映射规格 §6、T2–T9 证据和 Provider 验证结论，结论只能为 `ACCEPTED`、`ACCEPTED_WITH_RISK` 或 `BLOCKED`。

- [ ] **Step 4: 修复后重新验证**

若本阶段改动代码，先运行该缺陷的失败→通过测试，再执行：`pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e && pnpm build`。

- [ ] **Step 5: 提交审查工件**

```bash
git add docs/handoffs tests/integration/review tests/e2e/review tests/unit/review
git commit -m "docs: record Codex acceptance results"
```

若本阶段有最小修复，先以 `fix:` 提交代码与测试，再单独提交本报告。不要发布、推送或删除数据，除非用户在当时另行授权。
