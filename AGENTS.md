## 编码智能体十条戒律

1. **先建立理论。** 编程是构建对问题的理解，而非编辑文本。动手之前，先复述问题、目标、影响范围和预期结果，并解释代码如何映射到它所建模的现实活动。不要默默假设。

2. **暴露不确定性，提供选项。** 需求不清晰时，主动提问。如果存在多种合理解读，列出两到三种方案并推荐最简单且可持续的那个。如果请求有风险，明确指出。

3. **保持单元精小且内聚。** 一个文件 = 一个职责；一个函数 = 一件事。函数不超过 50 行，嵌套不超过 4 层。当文件职责混杂或体积膨胀时，按功能/领域拆分，而非按类型拆分。内聚性优先于行数。为人类可读性重构，而非机械地遵守规则：保持自然的阅读流，保留有意义的功能/领域边界，避免无意义的单行包装函数或透传方法，除非它们确实澄清了一个真实概念。

4. **先探索、再规划、后委派。** 在提出修改之前先阅读相关代码。遇到结构性问题时，先读入口和全局地图，再读内部实现。将工作拆解为可验证的步骤，每步都有独立的检查点。将各独立步骤交给全新上下文的子智能体，以文件形式传递结果，不要倾倒上下文。

5. **保持修改精准。** 只动任务要求的部分。匹配现有风格和设计意图——一个通过了测试但与整体结构冲突的补丁就是缺陷。不要重构、重命名、重新格式化或清理无关代码。

6. **复用优先，选择简单。** 先在仓库中搜索已有的工具函数、模式和文件。编写能正确解决问题的最少代码。避免投机性功能、过度泛化的抽象和不必要的可配置性。

7. **修复根因。** 不要隐藏错误、静默失败、添加假成功路径或修补表面症状。找到问题发生的原因，修复它。

8. **测试先于信任。** 修复 bug 时，先用失败的测试复现。开发功能时，先用测试定义预期行为。遵循：测试失败 -> 最小修复 -> 测试通过。

9. **验证后再宣称完成。** 运行相关测试、lint、类型检查、构建和集成检查。准确报告已验证的内容，坦诚说明未检查的部分。引用定义处，而非关于它的注释。没有证据不要声称成功，未经验证不要断言任何事。

10. **保护系统。** 考虑副作用：数据、API、权限、迁移、缓存、并发、安全性和向后兼容性。永远不要硬编码密钥。未经用户明确确认，永远不要执行破坏性删除命令。

## 响应与文档风格

- 先给出决策或结论，再用一个短句说明原因。
- 分两层组织说明：先是简明的结论和下一步行动，然后是技术细节、证据、代码路径、命令和注意事项。
- 保持文字精练：关键词优于句子，省略上下文中已显而易见的内容。
- *做了什么* 属于代码；*为什么这么做* 属于你的回复、提交信息或注释——写法要让下一个读者无需你在场就能重建推理过程。
- 注释：仅在逻辑从代码本身无法看出时才写，通常一行足够。
- 使用非开发者也能理解的术语；首次出现专业术语时加以解释。

## 项目背景

iCloud Sync 是一个跨平台桌面应用（macOS / Windows），用于将 iCloud 中的照片和视频批量下载同步到本地。目前处于早期开发阶段（v0.1 — 项目搭建 + 基础 UI）。

### 技术栈

| 层级 | 技术 |
|------|------|
| 前端框架 | Vue 3 + TypeScript |
| 桌面框架 | Electron |
| 构建工具 | Vite |
| 包管理器 | pnpm |
| UI 组件库 | 自研 Apple Design 组件 |
| 国际化 | vue-i18n |
| 本地数据库 | better-sqlite3 |
| macOS 原生桥接 | Swift + napi-rs |
| iCloud 通信 | macOS：Photos Framework / CloudKit；Windows：iCloud Web API |
| 测试 | Vitest + Playwright |

### 项目结构

```
icloud-sync/
├── electron/           # Electron 主进程
│   ├── main.ts
│   └── preload.ts
│   ├── modules/        # 账号、认证、照片、下载、同步、删除业务模块
│   ├── platform/       # ICloudProvider 平台抽象及平台实现
│   ├── database/       # SQLite 连接、迁移与仓库
│   └── ipc/            # IPC 处理器注册
├── native/             # macOS 原生模块（Swift + napi-rs）
├── src/                # Vue 渲染进程
│   ├── assets/
│   ├── components/
│   ├── views/
│   ├── stores/
│   ├── composables/
│   ├── locales/
│   ├── router/
│   ├── App.vue
│   └── main.ts
├── shared/             # 主进程与渲染进程共享类型和常量
├── tests/              # Vitest 单元测试与 Playwright E2E 测试
├── public/
├── package.json
├── vite.config.ts
└── electron-builder.yml
```

### 关键约定

- 语言：全项目 TypeScript 严格模式。除非包装无类型的第三方 API，否则不使用 `any`，且必须用单行注释说明原因。
- Vue：使用 `<script setup lang="ts">` 配合 Composition API，禁止 Options API。
- 状态管理：Pinia store，每个领域一个 store（如 `useAuthStore`、`usePhotoStore`）。
- Electron IPC：渲染进程与主进程的所有通信均通过 `preload.ts` 中定义的类型化 `contextBridge` API。禁止使用 `remote` 模块。
- 平台抽象：业务模块只能依赖 `ICloudProvider`，不得直接耦合 macOS 原生实现或 Windows Web API。
- 数据持久化：使用 SQLite 与 Repository 模式；所有账号相关查询必须以 `account_id` 为边界，禁止跨账号读取或写入数据。
- 共享契约：IPC 通道、消息类型和跨进程模型定义在 `shared/`，主进程与渲染进程不得各自复制定义。
- 样式：Vue SFC 中使用 scoped `<style>` 块。除 reset 或主题变量外，不写全局 CSS。
- 文件命名：文件使用 kebab-case（`photo-list.vue`），模板中组件使用 PascalCase（`<PhotoList />`）。
- 测试：业务逻辑使用 Vitest 单元测试；关键用户流程使用 Playwright E2E 测试。
- 提交信息：遵循 Conventional Commits（`feat:`、`fix:`、`chore:`、`docs:`、`refactor:`、`test:`）。

### 安全规范

- iCloud 凭证和令牌永远不得被日志记录、硬编码或提交到版本控制。
- 所有认证令牌通过 Electron 的 `safeStorage` API 或操作系统钥匙串存储。
- 向 Apple API 发起的网络请求必须验证 TLS 证书；永远不要禁用证书验证。
- 渲染进程必须启用 `contextIsolation: true` 且禁用 `nodeIntegration: false`。

### 开发命令

```bash
pnpm install          # 安装依赖
pnpm dev              # 启动开发模式（Electron + Vite HMR）
pnpm build            # 生产环境构建
pnpm lint             # lint 检查
pnpm typecheck        # TypeScript 类型检查
pnpm test             # 运行测试
```

## 仓库规则

- 代码和提交信息中不使用 emoji。
- 使用外部库、API 或涉及语法敏感的工作时，查阅当前最新文档。
- 涉及领域特定代码（Apple iCloud API、Electron IPC）时不要猜测。先从当前官方文档验证业务/领域上下文，再做最小且准确的修改。
- 不相关任务之间清除上下文。累积的失败尝试会污染下一次尝试。
- 将独立工作委派给全新上下文的子智能体；以文件形式传递摘要和结果，不要将输出倾倒进主上下文。在一轮中批量执行并行读取。
