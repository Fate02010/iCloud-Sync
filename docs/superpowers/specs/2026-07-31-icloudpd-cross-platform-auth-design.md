# iCloudPD 跨平台认证与直接同步设计

## 目标

将 macOS 和 Windows 的 iCloud Photos 认证与下载统一交给用户安装的 `icloudpd`。iCloud Sync 只负责启动、状态、目录选择、日志和本地索引；不再收集、传递、保存或记录 Apple ID 密码、2FA 代码、Cookie 或网页响应内容。

原图只由 `icloudpd` 直接写入用户选择的目标目录（可为外接 SSD）。应用不得经 PhotoKit、iCloud for Windows 目录、临时目录或自身缓存复制原图。

## 已确认的产品决定

- 两个平台都需要 iCloud 授权，但授权由 `icloudpd` 的本机 WebUI 完成。
- 登录页保留 Apple ID 邮箱输入，仅用于启动对应账户的代理会话；移除密码输入、显示密码按钮和应用内 2FA 表单。
- `icloudpd` 为用户自行安装的高级依赖；应用不下载、不捆绑、不自动更新该可执行文件。
- 仅支持下载与增量同步，绝不生成 `--auto-delete`、`--delete-after-download`、`--keep-icloud-recent-days` 或任何删除/移动 iCloud 内容的参数。
- 代理会话失效时，用户重新执行同一授权流程；应用不得尝试复用当前失效会话模拟 Apple 登录。
- 因 `icloudpd` 使用未公开网页协议，UI 必须标记为“高级兼容模式”，说明 Apple 可改变兼容性；ADP 与 FIDO 不受支持。

## 范围

### 本次包含

1. 用代理 WebUI 认证替换 Electron 内的 Apple ID 密码登录。
2. 将现有 macOS `DirectBackupAgent` 演进为 macOS / Windows 共用的 `IcloudPdAgent`。
3. 认证成功后直接向用户目标目录执行初次下载或增量同步。
4. 用目标目录中的文件建立本地索引和预览；缩略图只能来自目标目录的文件，不能触发 PhotoKit 或系统 iCloud 客户端下载。
5. 在授权、会话检查、进程启动、下载、代理退出和目标卷变化处记录脱敏状态日志。

### 本次不包含

- 内置或修改 `icloudpd` 源码、其网页协议、Cookie 格式或密码提供器。
- 远端 iCloud 删除、移动、相册编辑、共享图库管理和存储用量查询。
- 从 macOS Photos 图库或 iCloud for Windows 同步目录导入原图。
- 自动绕过 ADP、FIDO、MFA 或 Apple 的网页访问设置。

## 前置条件与兼容性

- 用户安装的 `icloudpd` 版本必须支持 `--auth-only`、`--password-provider webui` 和 `--mfa-provider webui`；应用通过 `--version` 检查，低于 1.21.0 时拒绝启动并提供升级提示。
- 用户需要在 Apple 账户中启用“网页访问 iCloud 数据”。
- 账户未启用 Advanced Data Protection，且认证不依赖 FIDO 硬件密钥。
- 中国大陆网络可由用户在高级设置中选择 `.cn` 域；默认 `.com`。该选择只传给代理的 `--domain`，不改变系统网络设置。
- 同一台设备同时只允许一个授权过程，因为代理 WebUI 使用固定的本地端口 8080。

## 架构

```text
Renderer: 授权向导 / 同步设置 / 本地图库
        │ typed IPC（仅 Apple ID、可执行文件路径、目标目录、非敏感选项）
Main: IcloudPdAuthManager ──spawn──> icloudpd --auth-only
        │                                 │
        │ open http://127.0.0.1:8080       └─ WebUI 接收密码与 MFA
        │
        ├─> 受限会话目录（代理 Cookie；Electron 不读取内容）
        ├─> IcloudPdSyncManager ──spawn──> icloudpd --directory <target>
        └─> LocalBackupIndexer ──scan───> 目标目录中的文件
```

`IcloudPdAuthManager` 只处理代理的启动、端口可用性、退出状态与会话生命周期。`IcloudPdSyncManager` 只构建无破坏性同步参数并管理进程。`LocalBackupIndexer` 只读取已选择目标目录，向现有照片视图提供本地文件元数据和缩略图。

## 认证流程

1. 用户输入 Apple ID 邮箱，选择或确认 `icloudpd` 可执行文件。
2. 主进程验证可执行文件、版本、会话目录及本机 8080 端口。任何失败都返回结构化错误，且不创建账号记录。
3. 主进程以参数启动代理：

```text
icloudpd --auth-only
  --username <apple-id>
  --cookie-directory <private-session-directory>
  --password-provider webui
  --mfa-provider webui
  --use-os-locale
  [--domain cn]
```

4. 主进程只打开 `http://127.0.0.1:8080`。应用不嵌入该页面、不读取页面字段，也不代理 WebUI 请求。
5. 用户在本机浏览器完成密码与 MFA 输入。代理成功退出（状态码 0）后，主进程记录“代理认证成功”，创建或切换本地账号，并显示同步设置。
6. 非零退出、端口被占用、超时或用户取消时，主进程返回相应错误，不保存部分认证状态。日志仅记录代理版本、阶段、退出类别、耗时和受控错误码。

代理会话文件位于 `app.getPath('userData')/icloudpd-sessions/<account-hash>/`，目录权限为仅当前用户可读写。`<account-hash>` 是规范化 Apple ID 的 SHA-256 截断值；明文 Apple ID 不出现在路径、日志或代理输出持久化中。该目录不位于外接 SSD，且不包含照片或视频。

## 同步与单份原图规则

初次同步和后续增量同步都由同一代理会话和目标目录执行。安全参数基线为：

```text
icloudpd
  --username <apple-id>
  --cookie-directory <private-session-directory>
  --directory <target-directory>
  --watch-with-interval <validated-seconds>
  --no-progress-bar
  --use-os-locale
  [--domain cn]
```

- 目标目录必须由用户通过系统目录选择器指定；Mac 外接卷身份检查和预留空间保护沿用现有策略，Windows 使用目录可访问性与可用空间检查。
- 应用不得设置 `--password`，不得将密码作为环境变量、标准输入、日志字段或 IPC 参数传递。
- 应用不得设置任何删除、移动或远端修改参数。
- 目标目录是唯一原图落盘位置。索引数据库仅保存元数据、路径、文件大小、时间和校验摘要；预览缓存必须位于目标目录的 `.icloud-sync-preview/`，可被用户清理且不保存原始文件。
- 本地图库页面仅显示该索引中的文件。未同步的远端照片不会在应用中显示为可下载项；这避免了为预览触发系统照片库下载或产生内部临时原图。

## 错误与恢复

| 错误码 | 条件 | 用户操作 |
|---|---|---|
| `agent:not_installed` | 找不到或无法执行 `icloudpd` | 选择正确可执行文件或安装受支持版本 |
| `agent:unsupported_version` | 缺少 WebUI 所需能力 | 升级到 1.21.0 或更高版本 |
| `agent:webui_port_in_use` | 8080 已被占用 | 关闭占用服务后重试 |
| `auth:agent_cancelled` | 用户关闭代理 WebUI 或终止进程 | 重新授权 |
| `auth:agent_failed` | 代理非零退出 | 在不含敏感数据的诊断摘要下重新授权或查看代理输出 |
| `auth:session_expired` | 增量任务提示需再次认证 | 点击“重新授权” |
| `agent:unsupported_account_security` | ADP 或 FIDO 阻断代理 | 该账户无法使用高级兼容模式；不尝试绕过 |
| `download:dir_unavailable` | 目标卷断开或目录不可访问 | 连接原目标卷后恢复 |
| `download:disk_full` | 目标卷低于安全余量 | 释放目标卷空间后恢复 |

现有 `auth:server_unavailable` 不再用于代理认证；它只保留给未来已验证的网络 Provider，避免把本地配置、端口或代理兼容性错误伪装成 Apple 服务故障。

## 安全与日志

- Electron 的类型化 IPC 契约不包含 password、MFA code、Cookie、WebUI HTML 或代理原始输出。
- 所有子进程参数采用参数数组，禁止 shell 拼接；仅允许设计中列出的白名单参数。
- 不将代理输出原样写入文件。仅从其退出码和已定义状态标记生成结构化日志。
- 会话目录、Cookie 与代理可执行文件路径不通过渲染进程暴露；“清除授权”仅删除该账号的会话目录，须二次确认。
- 原图目录和会话目录绝不相同；清除授权绝不删除目标照片目录。

## 测试与验收

1. 单元测试：参数白名单、禁止密码参数、账号哈希路径、端口占用、版本拒绝、非零退出、会话清理和错误映射。
2. 单元测试：跨平台目标目录验证、外接卷变化、空间不足、增量任务恢复和索引不读取系统图库。
3. 组件测试：登录页无密码字段；授权按钮只传 Apple ID；高级限制与错误提示可见。
4. 集成测试：使用 fake `icloudpd` 可执行文件模拟 WebUI 就绪、成功、取消、会话过期和同步进度；断言日志不含密码、Cookie、完整目标路径或 Apple ID。
5. 人工验收：在隔离测试 Apple 账号上，使用用户安装的 `icloudpd` 完成浏览器 2FA；验证文件仅写入外接 SSD、应用内置盘没有原图、会话过期后只能重新授权、未传递任何删除参数。

## 迁移与发布

- 首次升级时，现有 WebProvider 会话不迁移，也不再尝试使用；用户需经代理重新授权。
- 现有 macOS 直接备份设置迁移为跨平台代理设置，保留用户选定的目标目录和可执行文件路径。
- 发布说明明确标注：这是高级兼容模式，依赖用户安装的 `icloudpd` 与 Apple 网页访问设置；不支持 ADP/FIDO，且 Apple 协议变更可能需要更新代理。
