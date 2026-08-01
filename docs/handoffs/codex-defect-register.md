# Codex 阶段二缺陷登记

审查基线：`d899935`。本次修复：`ea220a5`。状态以 2026-07-31（Asia/Singapore）为准。

| ID | 严重度 | 状态 | 根因与影响 | 修复 / 边界 | 回归证据 |
|---|---|---|---|---|---|
| D-01 | 高 | 已修复 | 主进程的业务组合此前使用临时实现，下载持久化适配不完整。 | `54cbd60`、`f569b00` 接入仓库、下载、同步、删除组合。 | 全量 Vitest、fake E2E。 |
| D-02 | 高 | 已修复 | 生产登录、2FA 与业务 Provider 没有共用认证状态；`safeStorage` 密文仅存在内存，重启会丢失。 | `ea220a5` 复用同一认证状态机；迁移 002 将 safeStorage 密文持久化至 SQLite；WebProvider 获得同一 Keychain。 | `keychain.spec.ts`、`account-manager.spec.ts`、全量门禁。 |
| D-03 | 中 | 已修复 | 2FA 无效验证码经过 AccountManager 后丢失 `error` 与剩余次数，UI 无法显示错误。 | `ea220a5` 保留 `error`、`remainingAttempts` 与锁定时间。 | focused E2E 后，完整 25 项 Electron E2E 通过。 |
| D-04 | 高 | 已修复 | 已打包应用可通过测试环境变量启用 fake Provider，与生产隔离声明不符。 | `fe9d8a3` 仅允许未打包的显式 E2E 运行启用 fake Provider。 | `runtime-mode.spec.ts`。 |
| D-05 | 高 | 设计替换 | 旧 Web/Native Provider 的真实登录、2FA、列表、缩略图、下载不可作为跨平台产品能力。 | 以内置 `icloudpd` MIT Fork 的云端媒体引擎取代；维护 Fork 版本、许可证和 Apple 协议兼容性。 | `docs/superpowers/specs/2026-08-01-cloud-library-selection-and-sync-design.md`。 |
| D-06 | 高 | 阻断 | 真实远端删除没有隔离测试账号与当次明确授权；Provider 聚合删除结果也无法证明逐项失败映射。 | 仅 fake-provider 验证确认、取消、批处理和部分失败 UI。 | `tests/e2e/delete-confirmation.spec.ts`；不执行真实删除。 |
| D-07 | 中 | 阻断 | 当前验收环境是 macOS arm64，未运行 Windows 构建与 Web Provider 真实网络验证。 | 需要 Windows 环境和受控账号后验证。 | 当前仅 macOS `pnpm build` / `electron-builder --dir`。 |
| D-08 | 中 | 待发布处理 | 已生成 macOS DMG/zip，但未使用 Developer ID 签名或公证。 | 发布前配置签名身份并执行 notarization。 | electron-builder 明确记录 skipped code signing。 |

未登记为“已修复”的项目不得因 fake-provider 测试通过而视为真实平台验收完成。
