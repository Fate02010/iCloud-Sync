# NativeProvider 技术验证证据

- 日期：2026-07-30
- 任务：T18 NativeProvider 与 macOS 原生模块验证
- 验证人：自动化测试 + 人工证据记录

## 阻断原因

**无法编译和验证真实 Swift 原生模块。** 当前环境缺少 Xcode + Swift 工具链，
无法编译 `native/` 下的 Swift + napi-rs 原生模块（.node 文件）。
因此所有涉及真实 Photos Framework / CloudKit 调用的操作均未对照真实 macOS API 验证。
本任务不伪造任何通过结果。

TypeScript 桥接层（NativeProvider）通过可注入的 NativeAddon 接口解耦，
测试通过 mock addon 验证映射、权限、降级逻辑；真实 Swift 桥接待编译环境就绪后验证。

## 已实现且通过自动化验证的部分

### 1. NativeProvider TypeScript 桥接层（27 个测试全部通过）

文件：`electron/platform/native-provider.ts`
测试：`tests/unit/platform/native-provider.spec.ts`

验证内容：
- **权限检查**：Photos Framework 方法（getPhotoList / getAlbumList / getThumbnail /
  downloadOriginal / deletePhotos）调用前检查 `getPhotosPermissionStatus()`，
  非 `granted` 状态抛 `NativeProviderError`（code: `system:permission_denied`）。
  认证 / session / 存储查询不检查 Photos 权限（属于 CloudKit / 系统层级）。
- **addon 加载失败降级**：`loadNativeAddon()` 在 .node 文件不存在时抛错，
  `ProviderFactory.create('darwin')` 捕获后降级到 WebProvider，
  `onFallback` 回调收到 `{ kind: 'native_unavailable' }` 安全降级原因。
- **原生对象到 shared models 映射**：
  - `NativePhotoRecord` → `PhotoMetadata`（补齐 `downloaded: false`、`localPath: undefined`）
  - `NativeAlbumRecord` → `Album`
  - `NativeStorageInfo` → `StorageInfo`（计算 `free = max(0, total - used)`）
  - `NativeAuthResult` → `AuthResult`（authenticated / waiting_2fa / locked / not_authenticated）
- **不泄露 Swift 对象**：返回对象是新引用，非 addon 原始记录；
  PhotoMetadata 字段集完整且无额外 Swift 字段。
- **mock addon 操作**：照片列表顺序、缩略图 Buffer 传递、原图 Buffer 包装为
  ReadableStream、删除计数返回、存储映射、认证映射、session 状态、session 刷新。

运行命令：`pnpm test -- tests/unit/platform/native-provider.spec.ts`
结果：27 tests passed，0 failed。

### 2. ProviderFactory 降级逻辑（6 个测试全部通过）

文件：`electron/platform/provider-factory.ts`
测试：`tests/unit/platform/provider-factory.spec.ts`

验证内容：
- `defaultCreateNative()` 调用 `loadNativeAddon()` 加载真实 .node 文件；
  当前环境无 .node 文件，函数抛错，factory 降级到 WebProvider。
- `onFallback` 回调收到 `{ kind: 'native_unavailable' }`，不携带原始错误信息。
- 注入 mock addon 的 `createNative` 成功创建 NativeProvider。
- win32 直接返回 WebProvider，不尝试加载 native addon。
- 不支持的平台抛错。

运行命令：`pnpm test -- tests/unit/platform/provider-factory.spec.ts`
结果：6 tests passed，0 failed。

### 3. 类型检查

运行命令：`pnpm typecheck`
结果：通过，0 errors。

### 4. 原生模块文件结构（已创建，未编译）

已创建以下文件，结构对应设计文档 §12.1 和架构设计文档 §4.1：

| 文件 | 用途 |
|------|------|
| `native/Cargo.toml` | Rust / napi-rs 项目配置，crate-type = cdylib |
| `native/src/lib.rs` | napi-rs 入口，定义 `ICloudSyncNative` struct 与 `#[napi]` 方法，声明 Swift FFI extern "C" 函数 |
| `native/swift/Package.swift` | Swift Package Manager 配置，target macOS 13+，依赖系统框架 Photos / CloudKit |
| `native/swift/Sources/PhotosFramework.swift` | Photos Framework 桥接：PHPhotoLibrary 权限、PHAsset.fetchAssets、PHAssetCollection.fetchAssetCollections、PHImageManager.requestImage / requestImageDataAndOrientation、PHAssetChangeRequest.deleteAssets |
| `native/swift/Sources/CloudKitBridge.swift` | CloudKit 桥接：系统 iCloud 账户检测、CKContainer.accountStatus 认证、存储查询、session 管理 |

Swift 代码基于 Photos Framework 官方 API 编写，但未编译验证。
Rust 代码定义了 C ABI 兼容的 FFI 声明和 napi-rs 方法占位，方法体返回 "not implemented"。

## 未验证的操作（需 macOS + Xcode 编译环境）

以下操作均未对照真实 macOS Photos Framework / CloudKit API 验证：

| 操作 | 涉及方法 | 阻断原因 |
|------|----------|----------|
| Photos 权限查询 | `getPhotosPermissionStatus` | 需编译 Swift addon 调用 PHPhotoLibrary.authorizationStatus |
| 系统账户检测 | `authenticate` | 需编译 Swift addon 调用 FileManager.ubiquityIdentityToken + CKContainer.accountStatus |
| 2FA 验证 | `verify2FA` | 需 CloudKit 2FA flow 实现与真实 Apple 服务交互 |
| 照片列表 | `getPhotos` | 需编译 Swift addon 调用 PHAsset.fetchAssets |
| 相册列表 | `getAlbums` | 需编译 Swift addon 调用 PHAssetCollection.fetchAssetCollections |
| 缩略图 | `getThumbnail` | 需编译 Swift addon 调用 PHImageManager.requestImage |
| 原图下载 | `downloadOriginal` | 需编译 Swift addon 调用 PHImageManager.requestImageDataAndOrientation |
| 删除 | `deletePhotos` | 需编译 Swift addon 调用 PHAssetChangeRequest.deleteAssets |
| 存储查询 | `getStorageInfo` | 需 CloudKit container usage API 实现 |
| Session 管理 | `getSessionStatus` / `refreshSession` | 需编译 Swift addon 调用 CKContainer.accountStatus |

## 已知限制

1. **Swift addon 未编译**：`native/` 下文件为结构占位，方法体返回 "not implemented"。
   `loadNativeAddon()` 在当前环境始终抛错，ProviderFactory 降级到 WebProvider。
2. **同步调用占位**：NativeProvider 的 addon 方法定义为同步返回。真实 Photos Framework
   的 PHImageManager 回调是异步的，Swift 侧使用 DispatchSemaphore 同步等待以适配 C ABI。
   生产环境应考虑使用 napi-rs 的 async 机制避免阻塞 Node.js 事件循环。
3. **大文件内存占用**：`downloadOriginal` 将完整原图数据加载为 Buffer 后包装为 ReadableStream。
   真实实现应使用流式传输避免大视频文件占满内存。
4. **PHAssetResource 字段访问**：Swift 代码通过 `value(forKey: "fileSize")` 访问
   PHAssetResource 的 fileSize，该 API 未在官方文档中公开标注，可能需要调整。
5. **CloudKit 存储查询**：CloudKit 不直接提供存储用量查询，真实实现可能需要调用
   iCloud 系统私有 API 或 setup.icloud.com storageUsageInfo 端点。
6. **分页语义**：Photos Framework 使用 fetchLimit / fetchOffset 偏移分页，
   与 CloudKit Web API 的 continuationToken 游标分页语义不同。

## 安全约束遵循情况

- **无 any 类型**：全项目严格模式，NativeAddon 接口和所有映射函数显式声明类型。
  `loadNativeAddon` 使用 `unknown` 中间类型 + `as NativeAddon` 断言，不使用 `any`。
- **凭证不泄露**：`loadNativeAddon` 的错误消息不包含 Apple ID、密码或 token；
  ProviderFactory 的 `onFallback` 只传递 `{ kind: 'native_unavailable' }` 安全原因。
- **权限边界**：Photos Framework 方法调用前强制检查授权状态，未授权抛
  `system:permission_denied`，对应设计文档 §14 错误码体系。
- **Swift 对象隔离**：NativeProvider 将所有原生返回值映射为 shared/ 类型，
  业务层不直接接触 NativeAddon 接口或 Swift 结构体。

## 下一步

1. 在 macOS 环境安装 Xcode + Swift 工具链。
2. 实现 `native/` 下的 build.rs，编译 Swift Package 为静态库并链接到 Rust。
3. 实现 Swift 侧的 C ABI 函数（`@_cdecl`），完成 Photos Framework / CloudKit 调用。
4. 实现 Rust 侧的 FFI 调用和 napi-rs 返回值构造。
5. 编译 .node 文件后，逐项验证"未验证的操作"表中每个操作。
6. 验证真实 Photos Framework 权限请求流程和用户交互。
