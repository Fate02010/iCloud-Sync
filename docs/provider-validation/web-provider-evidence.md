# WebProvider 技术验证证据

- 日期：2026-07-30
- 任务：T17 WebProvider 技术验证与实现
- 验证人：自动化测试 + 人工证据记录

## 阻断原因

**无经授权的 Apple 测试账号。** 当前环境无法对真实 Apple iCloud Web API 发起合法请求，
因此所有涉及网络通信的操作均未对照真实 Apple 响应验证。本任务不伪造任何通过结果。

## 已实现且通过自动化验证的部分

### 1. record mapper（纯函数，28 个测试全部通过）

文件：`electron/platform/web-record-mapper.ts`
测试：`tests/unit/platform/web-record-mapper.spec.ts`

验证内容：
- `mapAssetRecord`：将假设的 CPLAsset 记录映射为 `PhotoMetadata`（photo/video、默认值、必填校验）
- `mapAlbumRecord`：将假设的 CPLAlbum 记录映射为 `Album`（默认值、必填校验）
- `mapAssetListResponse`：空响应、分页（continuationToken/total）、多记录顺序保持
- `mapAlbumListResponse`：空响应、多记录顺序保持
- `mapStorageResponse`：字节数映射、free 钳制为非负
- `mapAccountLoginResponse`：dsInfo 提取、缺省回退
- `mapErrorResponse`：401/403/423/429/5xx/0/timeout → §14 错误码体系映射

运行命令：`pnpm test -- tests/unit/platform/web-record-mapper.spec.ts`
结果：297 tests passed（含新增 28 个），0 failed。

### 2. HTTP client 结构（编译通过，未运行时验证）

文件：`electron/platform/web-client.ts`

已实现：
- 基于 Node.js 全局 `fetch`（Node 18+），TLS 验证始终开启，无关闭入口
- `postJson` / `getJson` / `getBuffer` / `getStream` 四类请求方法
- 超时通过 `AbortController` 实现，超时抛出 `isTimeout: true` 的 `WebClientError`
- 非 2xx 响应抛出 `WebClientError`，携带结构化 `RawErrorBody`（httpStatus/serverErrorCode/message）
- session token（cookie 串）仅存于内存，不持久化、不写入日志
- `setSessionToken` / `getSessionToken` / `clearSession` 供 provider 经 Keychain 管理

### 3. WebProvider 接口实现（编译通过，未运行时验证）

文件：`electron/platform/web-provider.ts`

已实现：
- 完整实现 `ICloudProvider` 接口的 11 个方法
- 委托 `HttpClient` 发起请求、委托 record mapper 转换响应
- session token 仅通过 `Keychain` 持久化（`loadToken` / `saveToken`），从不落盘明文
- 端点来自内部设计文档 §12.2，代码中明确标注"未验证"
- `deletePhotos` 抛错（T17 范围明确禁止执行删除）
- 错误经 `mapErrorResponse` 映射到 §14 错误码后返回 `AuthResult`
- 无参构造函数保持兼容（`ProviderFactory` 默认 `new WebProvider()`）

### 4. 类型检查

运行命令：`pnpm typecheck`
结果：通过，0 errors。

## 未验证的操作（需人工 + 真实 Apple 账号）

以下操作均未对照真实 Apple iCloud Web API 验证，端点 URL、请求体、响应体结构
均来自内部设计文档 §12.2 的假设，可能与真实 API 不一致：

| 操作 | 涉及方法 | 阻断原因 |
|------|----------|----------|
| 登录 / 2FA | `authenticate`、`verify2FA` | 需真实 Apple ID 凭证与受信任设备 |
| 单页照片列表 | `getPhotoList` | 需已认证 session 与真实 CPLAsset 响应 |
| 相册列表 | `getAlbumList` | 需已认证 session 与真实 CPLAlbum 响应 |
| 缩略图下载 | `getThumbnail` | 需已认证 session 与真实 asset download URL |
| 单原图下载 | `downloadOriginal` | 需已认证 session 与真实 asset download URL |
| 存储空间查询 | `getStorageInfo` | 需已认证 session 与真实 storageUsageInfo 响应 |
| session 刷新 | `refreshSession` | 需已认证 session |
| 删除 | `deletePhotos` | T17 范围禁止执行删除；端点未验证 |

## 已知限制

1. **端点未验证**：`SIGNIN_URL`、`VERIFY_2FA_URL`、`ACCOUNT_LOGIN_URL`、`STORAGE_INFO_URL`
   均来自内部设计文档，未对照 Apple 官方文档确认。
2. **请求/响应体结构未验证**：`SignInRequestBody`、`SignInResponseBody`、`RawAssetRecord`、
   `RawAlbumRecord`、`RawStorageResponse`、`RawAccountLoginResponse` 均为假设契约，
   真实 Apple 响应需要一个适配层。
3. **cookie 捕获为 best-effort**：`HttpClient` 通过 `res.headers.get('set-cookie')` 捕获 cookie，
   未实现完整 cookie jar 语义（多 cookie 合并、过期、domain/path 匹配）。
4. **分页语义未对齐**：CloudKit 使用 continuationToken 游标分页，而 `PhotoListOptions` 使用
   page/pageSize 偏移分页；当前实现仅以 `resultsLimit` 限制单页大小，未实现跨页游标管理。
5. **`deletePhotos` 抛错**：T17 任务范围明确禁止执行删除，该方法直接抛错而非调用 records/modify。

## 安全约束遵循情况

- TLS 验证始终开启：`HttpClient` 不提供任何关闭入口，依赖 Node.js 默认行为（系统信任库）。
- session 只交给 keychain：`WebProvider` 通过 `Keychain.saveToken` / `loadToken` 持久化 session，
  `HttpClient` 仅在内存中持有，不落盘、不日志。
- 凭证不硬编码：所有 URL 为公开端点，不含凭证；密码只传入请求体，不缓存。
- 无 `any` 类型：全项目严格模式，所有类型显式声明。

## 下一步

需要 Apple 授权测试账号后，逐项验证"未验证的操作"表中每个操作，并据此修正
端点 URL、请求体结构、响应体适配层与 cookie jar 实现。
