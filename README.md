# iCloud Sync

> 跨平台 iCloud 照片与视频下载同步工具，支持 macOS 和 Windows。

[![License](https://img.shields.io/badge/license-MIT-blue.svg)]()
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey.svg)]()
[![Electron](https://img.shields.io/badge/electron-latest-47848f.svg)]()
[![Vue](https://img.shields.io/badge/vue-3.x-4FC08D.svg)]()

---

## 项目状态

**v0.1 — 当前开发基线** — 已实现云端图库浏览、选择下载、全量/增量同步、本地媒体库、账号隔离和八主题。2026-08-14 的 `pnpm test` 结果为 720 个 Vitest 测试通过。真实 Apple 账号授权、大型图库、正式打包产物和云端删除仍须人工验收。

---

## 简介

iCloud Sync 是一个基于 **Vue 3 + Electron** 的桌面应用，用于将 iCloud 中的照片和视频批量下载同步到本地。

无论你使用的是 macOS 还是 Windows，都可以通过简洁的图形界面完成 iCloud 照片库的本地备份。

### 正式打包版的运行路径

- 正式打包应用启动内置媒体引擎，并在本机浏览器完成 Apple 授权；Electron 渲染进程不接收密码、2FA 验证码或 Cookie。
- 照片、相册、缩略图、原图下载和同步均通过内置引擎访问；主进程只通过带临时 Bearer Token 的本机回环接口通信。
- 未打包开发环境才会按平台使用 `NativeProvider`（macOS Photos Framework/CloudKit）或 `WebProvider`（iCloud Web API）兼容路径。
- 云端删除由 Provider 能力开关控制：正式打包版和 WebProvider 当前保持禁用；NativeProvider 仅在获得 macOS 照片权限后允许使用，并且必须人工验收。

### 为什么需要它？

- Apple 官方未提供 Windows 上便捷的 iCloud 照片批量下载方案
- macOS 上虽然有照片 App，但批量导出体验不佳
- 需要一个跨平台、可视化的工具来统一管理 iCloud 照片备份

---

## 功能实现与边界

- [x] 项目初始化
- [x] 内置引擎浏览器授权与会话恢复
- [x] 云端照片库、相册列表、时间/类型/相册筛选
- [ ] 相册卡片进入相册内照片列表的完整路由联动
- [x] 照片/视频批量下载
- [x] 下载进度展示
- [x] 自定义下载目录与年、年月、年月日、扁平目录结构
- [x] 首次全量同步与后续增量同步
- [x] 原始质量下载（不提供压缩质量转换）
- [x] 下载历史记录
- [x] 多账号管理与账号隔离
- [x] 断点续传、暂停/恢复与失败重试
- [x] 本地媒体库：检查缺失、重新下载、清除记录、移入废纸篓/回收站
- [x] 条件式双端删除保护：Provider 能力校验与 `DELETE` 二次确认
- [ ] 正式打包版的真实云端删除能力与人工验收
- [x] 八主题、预览缓存上限和网络模式设置

---

## 技术栈

| 类别 | 技术 |
|------|------|
| 前端框架 | Vue 3 + TypeScript |
| 桌面框架 | Electron |
| 构建工具 | Vite |
| UI 组件库 | 自研 Apple Design 组件；时间筛选复用 Element Plus |
| 国际化 | vue-i18n（中文、英文） |
| 本地数据库 | better-sqlite3（SQLite，按 `account_id` 隔离） |
| macOS 原生桥接 | Swift + napi-rs（未打包兼容路径） |
| 正式版 iCloud 通信 | 内置 Python/icloudpd Fork 媒体引擎 + 本机回环 HTTP 客户端 |
| 未打包兼容通信 | macOS NativeProvider；Windows 或 macOS 降级使用 WebProvider |
| 测试 | Vitest + Playwright |
| 包管理 | pnpm |

---

## 快速开始

### 环境要求

- Node.js >= 18
- pnpm >= 8

### 安装与运行

```bash
# 克隆仓库
git clone https://github.com/Fate02010/iCloud-Sync.git
cd iCloud-Sync

# 安装依赖
pnpm install

# 启动开发模式
pnpm dev

# 构建生产版本（同时构建内置媒体引擎并执行 electron-builder）
pnpm build

# 运行测试
pnpm test          # Vitest 单元测试
pnpm build:vite    # E2E 运行前生成 Electron/Vite 构建产物
pnpm test:e2e      # Playwright Electron E2E 测试
```

`pnpm build` 的产物位于 `out/`：macOS 构建生成 DMG 和 ZIP，Windows 构建生成 NSIS 安装程序。公开发布前仍需配置对应平台的代码签名与人工验收。

---

## 项目结构

```
icloud-sync/
├── electron/           # Electron 主进程
│   ├── modules/        # 业务模块
│   ├── platform/       # iCloud 平台抽象与实现
│   ├── database/       # SQLite 数据访问
│   └── ipc/            # IPC 处理器
├── native/             # macOS 原生模块（Swift + napi-rs）
├── src/                # Vue 渲染进程
│   ├── components/     # 自研 UI 与业务组件
│   ├── views/          # 页面视图
│   ├── stores/         # Pinia 状态
│   └── locales/        # 国际化资源
├── shared/             # 跨进程共享类型与常量
├── vendor/             # 内置媒体引擎源码与运行时
│   └── icloud-media-engine/
├── tests/              # 单元与端到端测试
├── public/
├── package.json
└── docs/               # 产品、架构与功能设计
```

## 设计文档

- [产品需求文档](docs/产品需求文档.md)
- [架构设计文档](docs/架构设计文档.md)
- [详细功能设计文档](docs/详细功能设计文档.md)

---

## 路线图

| 阶段 | 目标 | 状态 |
|------|------|------|
| v0.1 | 核心功能、内置引擎与本地媒体库实现 | 当前开发基线 |
| v0.2 | 真实 Apple 账号、跨平台和正式打包验收 | 待人工验收 |
| v1.0 | 稳定版发布 | 待开始 |

---

## 参与贡献

欢迎提交 Issue 和 Pull Request。

1. Fork 本仓库
2. 创建特性分支 (`git checkout -b feature/your-feature`)
3. 提交变更 (`git commit -m 'feat: add some feature'`)
4. 推送到分支 (`git push origin feature/your-feature`)
5. 发起 Pull Request

---

## 许可证

[MIT](LICENSE)
