# iCloud Sync 托盘图标设计

## 目标

为 iCloud Sync 在 macOS 与 Windows 提供可见、易识别的托盘入口，确保关闭窗口后用户能恢复窗口或明确退出应用。

## 资源

- macOS：`build/tray-template.png`，18×18 单色模板图；图形为云朵加向下箭头，无背景、文字或颜色。主进程将它标记为 template image，使系统自动适配菜单栏深浅色外观。
- Windows：`build/tray.png`，32×32 彩色小图；延续应用图标的冰蓝、白色云朵和向下箭头，但简化细节以适合通知区域尺寸。

## 行为

- `electron/main.ts` 按 `process.platform` 加载对应资源，替换当前的空托盘图像。
- 左键点击托盘图标仍恢复、显示并聚焦主窗口。
- 托盘菜单的“退出”仍调用现有退出流程；关闭窗口仍只隐藏到托盘。
- 其他平台使用彩色图标作为安全回退。

## 验收

- macOS 模板图通过 `nativeImage.setTemplateImage(true)` 标记。
- Windows 与其他非 macOS 平台不设置模板标记。
- 路径选择逻辑由单元测试覆盖。
- 当前 macOS 包构建成功，且托盘资源包含在 `app.asar`。
