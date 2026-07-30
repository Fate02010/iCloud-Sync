# iCloud Sync

> 跨平台 iCloud 照片与视频下载同步工具，支持 macOS 和 Windows。

[![License](https://img.shields.io/badge/license-MIT-blue.svg)]()
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey.svg)]()
[![Electron](https://img.shields.io/badge/electron-latest-47848f.svg)]()
[![Vue](https://img.shields.io/badge/vue-3.x-4FC08D.svg)]()

---

## 项目状态

**v0.1 — 阶段一实现完成** — 架构与功能设计已完成，应用核心功能已实现并通过 324 单元测试 + 25 E2E 测试。WebProvider 和 NativeProvider 代码完成，真实 API 验证待阶段二。

---

## 简介

iCloud Sync 是一个基于 **Vue 3 + Electron** 的桌面应用，用于将 iCloud 中的照片和视频批量下载同步到本地。

无论你使用的是 macOS 还是 Windows，都可以通过简洁的图形界面完成 iCloud 照片库的本地备份。

### 为什么需要它？

- Apple 官方未提供 Windows 上便捷的 iCloud 照片批量下载方案
- macOS 上虽然有照片 App，但批量导出体验不佳
- 需要一个跨平台、可视化的工具来统一管理 iCloud 照片备份

---

## 功能规划

- [x] 项目初始化
- [x] iCloud 账号登录与认证
- [x] 照片库列表浏览
- [x] 照片/视频批量下载
- [x] 下载进度展示
- [x] 自定义下载目录
- [x] 增量同步（仅下载新增内容）
- [x] 按相册/日期筛选下载
- [ ] 原始质量 & 压缩质量选择
- [x] 下载历史记录
- [x] 多账号管理与账号隔离
- [x] 断点续传、暂停/恢复与失败重试
- [x] iCloud 照片远程删除

---

## 技术栈

| 类别 | 技术 |
|------|------|
| 前端框架 | Vue 3 + TypeScript |
| 桌面框架 | Electron |
| 构建工具 | Vite |
| UI 组件库 | 规划采用自研 Apple Design 组件 |
| 国际化 | 规划采用 vue-i18n |
| 本地数据库 | 规划采用 better-sqlite3（SQLite） |
| macOS 原生桥接 | 规划采用 Swift + napi-rs |
| iCloud 通信 | 规划采用 macOS Photos Framework / CloudKit；Windows iCloud Web API |
| 测试 | 规划采用 Vitest + Playwright |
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

# 构建生产版本
pnpm build

# 运行测试
pnpm test          # 单元测试 (324 tests)
pnpm test:e2e      # E2E 测试 (需先 pnpm build:vite)
```

---

## 项目结构

```
icloud-sync/
├── electron/           # Electron 主进程
│   ├── modules/        # 业务模块
│   ├── platform/       # iCloud 平台抽象与实现
│   ├── database/       # SQLite 数据访问
│   └── ipc/            # IPC 处理器
├── native/             # macOS 原生模块（规划）
├── src/                # Vue 渲染进程
│   ├── components/     # 自研 UI 与业务组件
│   ├── views/          # 页面视图
│   ├── stores/         # Pinia 状态
│   └── locales/        # 国际化资源
├── shared/             # 跨进程共享类型与常量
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
| v0.1 | 项目搭建 + 基础 UI + 核心功能 | 阶段一完成 |
| v0.2 | 真实 Provider 验证与验收 | 待阶段二 |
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
