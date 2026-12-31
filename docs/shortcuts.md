# 快捷键和命令

[快速入门](getting-started.md) · [English](en/shortcuts.md)

按 `Ctrl+Shift+P`（macOS 为 `⌘+Shift+P`）搜索 `GitSlate`。可在 VS Code 的**键盘快捷方式**中按命令 ID 搜索和改键。下表中的 `Alt` 在 macOS 上对应 `Option`。没有默认快捷键的命令以「—」标记。

## 面板内操作

| 焦点所在位置 | 按键或操作 | 功能 |
| --- | --- | --- |
| 提交说明框 | `Ctrl+Enter` 或 `⌘+Enter` | 按当前模式提交 |
| 侧栏，输入框外 | `Tab` | 切换变更和透视，需要显示透视标签 |
| 多文件差异 | `[` / `]` 或 `Alt+↑` / `Alt+↓` | 上一个或下一个文件 |
| 统一差异 | `Shift` + 单击增删标记 | 在同一代码块内连续选择行 |
| 日志 | `↑` / `↓`，`Tab` | 移动选择，在提交和文件列表间切换 |
| 日志 | `Ctrl` 或 `⌘` + 单击，`Shift` + 单击 | 比较两个版本，或选择连续范围 |
| 日志 | `Enter` / `Esc` | 打开差异，或清除高亮、多选和比较 |

聚焦代码编辑器并关闭建议和查找框后，文件版本快捷键才会生效。只有在浏览历史版本时才能前进或返回工作区。`Esc` 也用于关闭全文件标注。复制提交号需要传入提交号，可直接单击 Blame 悬停卡片中的短提交号。

## 打开面板和管理更改

| 命令 | 默认快捷键 | 命令 ID |
| --- | --- | --- |
| 打开 Git 日志 | `Alt+Shift+G` | `gitslate.openGitLog` |
| 打开合并差异 (Combined Diff) | `Alt+Shift+D` | `gitslate.openCombinedDiff` |
| 查看提交差异 | — | `gitslate.openCommitDiff` |
| 查看文件历史 (File History) | — | `gitslate.openFileHistory` |
| 在侧边栏透视当前文件 (文件透视) | — | `gitslate.inspectCurrentFile` |
| 刷新 | — | `gitslate.refresh` |
| 撤销上次提交 (Soft Reset) | — | `gitslate.undoLastCommit` |
| 复制提交号（从 Blame 悬停卡片操作） | — | `gitslate.copyCommitHash` |
| 贮藏当前更改 (Stash) | — | `gitslate.createStash` |
| 导入 Git 补丁 | — | `gitslate.importPatch` |
| 打开设置 | — | `gitslate.openSettings` |
| 打开使用指南 | — | `gitslate.openGuide` |

## 分支、子模块与恢复

| 命令 | 默认快捷键 | 命令 ID |
| --- | --- | --- |
| 切换 / 新建分支 | `Alt+Shift+B` | `gitslate.switchBranch` |
| 切换 / 管理工作树 (Worktree) | `Alt+Shift+W` | `gitslate.switchWorktree` |
| 预览并清理已合并分支 | — | `gitslate.cleanupBranches` |
| 从历史恢复点创建分支 | — | `gitslate.recoverHistory` |
| 管理子模块 | — | `gitslate.manageSubmodules` |

## 编辑器和代码分享

| 命令 | 默认快捷键 | 命令 ID |
| --- | --- | --- |
| 上一文件版本 | `Alt+,` | `gitslate.previousRevision` |
| 下一文件版本 | `Alt+.` | `gitslate.nextRevision` |
| 选择历史版本 | `Alt+Shift+,` | `gitslate.pickRevision` |
| 回到工作区文件 | `Esc` | `gitslate.exitRevision` |
| 与分支、标签、提交或工作树比较 | — | `gitslate.compareFile` |
| 切换行内 Blame | — | `gitslate.toggleInlineBlame` |
| 切换全文件归属标注 | — | `gitslate.toggleFileBlame` |
| 代码热力图 | — | `gitslate.heatmap` |
| 关闭文件标注 | `Esc` | `gitslate.clearAnnotations` |
| 复制代码永久链接 | — | `gitslate.share.permanent` |
| 复制当前分支链接 | — | `gitslate.share.branch` |
| 复制 Markdown 永久链接 | — | `gitslate.share.markdown` |
| 在浏览器中打开 | — | `gitslate.share.open` |

[设置](settings.md) · [常见问题](faq.md)
