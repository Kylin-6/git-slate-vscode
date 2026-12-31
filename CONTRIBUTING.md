# Git & Engineering Workflow

本项目遵循标准大厂 Git 研发规范，确保提交历史清晰、可追溯、可随时发布。

## 1. 分支规范（Branching Model）

- `main`：主干保护分支，**始终保持可构建、可测试、可发布状态**。
- 开发新功能或修复问题统一从 `main` 切出短生命周期分支：
  - `feat/<short-topic>` — 新功能（如 `feat/sidebar-timeline`）
  - `fix/<short-topic>` — 缺陷修复（如 `fix/statusbar-priority`）
  - `refactor/<short-topic>` — 重构（不改变外部行为）
  - `perf/<short-topic>` — 性能优化
  - `docs/<short-topic>` — 文档与变更日志
  - `chore/<short-topic>` — 工程配置、依赖、CI、发版

## 2. 提交规范（Conventional Commits）

仓库已内置 `.githooks/commit-msg` 自动校验，所有提交标题必须符合：

```text
<type>(<scope>): <subject>
```

- **允许的 `type`**：
  - `feat`：新功能
  - `fix`：Bug 修复
  - `refactor`：代码重构
  - `perf`：性能优化
  - `style`：纯样式或格式调整（不影响逻辑）
  - `test`：新增或修改测试
  - `docs`：文档更新
  - `build`：构建脚本或打包配置
  - `ci`：CI/CD 配置
  - `chore`：杂项工程维护
  - `revert`：回滚历史提交
- **推荐 `scope`**：`sidebar`、`timeline`、`log`、`diff`、`blame`、`git`、`ui`、`keymap`、`release`、`repo`、`ci`。
- **原子提交原则**：每个提交只做一件独立、完整的变更；避免将无关重构、功能开发和格式化混在同一个提交中。

## 3. 本地校验与 Hooks

用 `pnpm install` 安装依赖，按 `F5` 启动扩展开发宿主，打开一个测试仓库。修改扩展端或 Webview 后，可用 `pnpm run build` 重新构建，或在两个终端分别运行 `pnpm run watch:ext` 和 `pnpm run watch:webview`。

- 设置的默认值、类型和校验位于 `src/shared/settings.ts`。新增配置时同步更新 `package.json`、两份 `package.nls*.json`、设置面板和中英文设置表。
- 扩展与 Webview 共用 `src/shared/i18n.ts` 和 `src/shared/messages.en.json`。保留命令链接和动态参数。用户输入、提交说明及路径作为参数传入。
- 离线指南位于 `docs/` 与 `docs/en/`。在两个目录同步维护章节，使用指南目录内的相对链接。`pnpm test` 会检查文档链接、配置默认值、导入示例和命令覆盖。

首次克隆或执行 `pnpm install` 时会自动启用 `.githooks/`（也可手动运行 `git config core.hooksPath .githooks`）：

- `pre-commit`：暂存区包含 `.ts` / `.tsx` 文件时自动执行 `pnpm run typecheck`。
- `commit-msg`：自动校验 Conventional Commits 格式。

合并前必须全部通过：

```bash
pnpm run typecheck
pnpm test
pnpm run build:prod
```

## 4. 版本迭代与发版规范（SemVer）

- 严格遵循 [Semantic Versioning](https://semver.org/)（`MAJOR.MINOR.PATCH`）：
  - `PATCH`（`0.4.x`）：仅向后兼容的 Bug 修复与微调
  - `MINOR`（`0.x.0`）：向后兼容的新特性或较大 UI/架构迭代
  - `MAJOR`（`x.0.0`）：不兼容的配置/协议变更
- 发版步骤：
  1. 更新 `package.json` 版本号、`CHANGELOG.md` 和 `README.md`
  2. 提交 `chore(release): vX.Y.Z`
  3. 打附注标签 `git tag -a vX.Y.Z -m "Release vX.Y.Z"`
  4. 执行 `pnpm run package` 构建生产 `.vsix`
