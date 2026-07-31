# Codex 阶段二验收报告

结论：**自动化范围 ACCEPTED_WITH_RISK；真实 Apple Provider、真实远端删除和 Windows 验收 BLOCKED。**

基线为 `d899935`，本次审查修复为 `ea220a5`。验收按照 `2026-07-30-codex-review-acceptance.md` 执行；真实凭证、cookie、Token、Apple API 原始响应均未读取或写入日志。

| 任务 | 结论 | 新鲜证据 |
|---|---|---|
| T1 输入与追踪 | ACCEPTED_WITH_RISK | 交接文档存在；历史文档仍将 T19/T20 标为待提交，已在 review log 标注。 |
| T2 IPC 与隔离 | ACCEPTED | `tests/unit/review/ipc-security.spec.ts`；静态搜索未发现 Node integration、remote、任意 send 或关闭隔离。 |
| T3 凭证、TLS、日志、Provider | ACCEPTED_WITH_RISK | `credential-safety.spec.ts`、`keychain.spec.ts`；safeStorage 密文持久化、日志脱敏通过。真实 Provider 证据仍为 BLOCKED。 |
| T4 SQLite 隔离与迁移 | ACCEPTED | `account-isolation.spec.ts`、`migrations.spec.ts`；新增迁移 002 也在事务与全量迁移中验证。 |
| T5 认证与账号 | ACCEPTED_WITH_RISK | `account-manager.spec.ts` 与 fake E2E 覆盖即时登录、2FA 成功/失败、锁定、账号切换与移除约束。真实 Apple 登录待授权。 |
| T6 浏览与筛选 | ACCEPTED_WITH_RISK | 虚拟滚动、选择和照片浏览单元/E2E 均通过；仅 fake-provider 数据。 |
| T7 下载故障与恢复 | ACCEPTED_WITH_RISK | 下载引擎单元测试与 fake E2E 覆盖暂停、恢复、失败重试、网络和目录错误；未在真实 iCloud 流上验证。 |
| T8 同步、历史、设置、通知 | ACCEPTED_WITH_RISK | Sync、history、settings、tray/notifier 单元测试与 fake E2E 通过。 |
| T9 删除安全 | ACCEPTED_WITH_RISK | 确认、取消、部分失败 fake E2E 通过；真实远端删除严格保持 BLOCKED。 |
| T10 门禁与打包 | ACCEPTED_WITH_RISK | `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm test:e2e --workers=1`、`pnpm build`、`pnpm exec electron-builder --dir` 均退出 0；packaged app 不接受 fake-provider 启动开关。 |

## 最终门禁摘要

- Vitest：37 个测试文件、338 项通过。
- Playwright Electron：25 项通过（串行执行）。
- 构建：macOS arm64 renderer、main、preload 均构建成功；生成 unpacked app、DMG、zip 和 blockmap。
- 发布限制：无 Developer ID Application 签名，因此产物不可作为正式 macOS 发布包；详见 D-07。

## 交付前仍需的人工验证

1. 提供隔离 Apple 测试账号和受信任设备，在当次授权下逐项验证 Web/Native 登录、2FA、浏览、缩略图、下载和会话恢复。
2. 在 Windows 环境构建并验证 Web Provider。
3. 若要验证远端删除，另行明确目标账号、目标照片和可恢复策略；不得复用日常账号。
4. 配置 Developer ID、签名与 notarization 后重新执行最终打包验收。
