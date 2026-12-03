# Repository Guidelines

## 项目结构

本仓库是基于 Tauri 2、React、TypeScript 和 Rust 的 Windows Buff 检测桌面应用。

- `src/features/buff-assistant/`：Buff 配置、模板编辑和悬浮窗界面。
- `src/hooks/useBuffAssistantController.ts`：前端运行状态控制器。
- `src/lib/buff-sentinel-api.ts`：前端可调用的 Tauri API 边界。
- `src-tauri/src/buff_assistant/`：窗口捕获、模板检测、时间轴、声音和持久化。
- `src-tauri/capabilities/`：主窗口和悬浮窗权限。
- `src-tauri/resources/buff-sounds/`：内置提示音。

不要提交 `node_modules/`、`dist/`、`src-tauri/target/` 或其他生成目录。

## 开发与验证命令

- `pnpm install`
- `pnpm dev`
- `pnpm tauri:dev`
- `pnpm typecheck`
- `pnpm test`
- `pnpm build`
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
- `cargo check --manifest-path src-tauri/Cargo.toml`
- `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings`
- `pnpm tauri:build`（仅用户明确要求生成本地测试包、重新打包或提供测试安装包时执行）

## 编码规范

TypeScript 和 React 使用 2 空格、单引号、无分号、每行不超过 100 字符。Rust 必须通过
`cargo fmt`。界面只通过 `src/lib/buff-sentinel-api.ts` 调用后端；窗口捕获、磁盘写入和系统能力留在
Rust 端。新增命令时同步更新 TypeScript 与 Rust 的参数和返回类型。

## 功能验证

提交前至少验证 TypeScript 构建、前端测试和 Rust `fmt/check/clippy`。Tauri 安装包构建的
执行条件见“本地测试包”。涉及捕获与悬浮窗时，还应手工覆盖：

- 100%、125%、150% 缩放和混合 DPI 多显示器
- 左侧或上方副屏产生的负坐标
- 游戏窗口最小化、关闭、重启后的自动重连
- 悬浮窗拖动、缩放、鼠标穿透和录屏排除
- 模板、遮罩、自定义声音和设置持久化

## 本地测试包

- 只有用户明确要求“生成本地测试包”“重新打包”或“提供测试安装包”时，才执行
  `pnpm tauri:build`、复制测试安装包或更新本地测试产物。
- 普通开发、缺陷修复、验证和 `pnpm build` 通过后，不得自动重新生成或覆盖本地测试包。
- 发版流程中的正式签名构建仍按“发布门禁”和 `docs/release.md` 执行。

## Git 提交与推送

用户明确要求“commit+push”时，表示需要提交当前确认范围内的改动，并将当前分支同时推送到
Gitee（`origin`）和 GitHub（`github`）。只有两个远端都推送成功才算完成；任一远端失败时，应明确
报告失败的远端和原因，不得把单远端推送成功描述为任务完成。

## 发布门禁

用户要求“发布”时，必须先读取 `docs/release.md`，整理拟发布版本和更新说明，并停下来让用户明确
确认更新说明。除非用户已经在当前对话中给出了明确的更新说明，否则不得自行推断、代写或使用默认
说明，也不得提前修改版本号、创建发布提交、打标签或推送发布标签。只有在用户明确确认后，才能继续
版本更新、验证、提交、双远端推送和标签发布流程。

## 安全提示

不要向前端开放通用文件系统、Shell 或任意命令执行权限。应用默认使用普通用户权限，不应通过
默认管理员权限绕过 Windows UIPI。
