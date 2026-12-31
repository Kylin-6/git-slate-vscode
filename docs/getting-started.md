# 快速入门

GitSlate · [English](en/getting-started.md)

## 安装和打开

需要 VS Code 1.85 或更高版本，以及能在仓库中运行的 Git 命令行。可在终端运行 `git --version` 检查。用以下任一方式安装。

- 在扩展视图搜索 `Kylin6.git-slate`，或打开 [Marketplace](https://marketplace.visualstudio.com/items?itemName=Kylin6.git-slate)。
- 从 [Releases](https://github.com/Kylin-6/git-slate-vscode/releases) 下载 VSIX，执行 VS Code 的「从 VSIX 安装」命令并选择文件。使用自定义配置文件时，先切到目标配置文件。

打开一个已有 Git 仓库的文件夹，单击活动栏的 **GitSlate**。多仓库工作区先用顶部下拉框选仓库，再核对分支名。命令面板里输入 `GitSlate` 可以找到设置、使用指南和各项操作。

## 用一次改动熟悉工作流

![示例仓库中选中缓存实现和测试，两个文档文件留在默认列表](images/changes.png)

1. 保存改动。在**变更**中单击文件，检查右侧的增删行。文件左边的箭头可在原地展开代码块。
2. 图中只想提交缓存修复。勾选 `src/cache.ts` 和 `test/cache.test.ts`，取消勾选其他文件。也可以先把这两个文件移到 [Cache policy 变更列表](changelists.md)。
3. 查看提交按钮上的计数。输入 `fix: skip expired map tiles`，确认只选了 2 个文件，点击**提交**。这一步只在本地创建提交。
4. 按 `Alt+Shift+G`，在 [Git 日志](git-log.md) 中选择新提交。右侧应只有实现和测试。回到变更列表，两份文档仍在工作区。

只想试用界面时可停在第 2 步。勾选列表本身不会执行 `git add`。要按行暂存，请用[统一差异视图](diff.md)。

## 接下来

- 维护多个任务时，用 `Alt+Shift+W` 新建工作树。新工作树默认尝试复制 `.clangd`、`compile_commands.json` 和 `.env`。创建前可在设置中移除含本机凭据的文件。
- 想带走部分改动时，先[搁置并在目标分支恢复](shelves.md)。
- 想找代码变动的原因时，打开一个已跟踪文件，单击[透视](blame.md)。
- 想整理尚未推送的提交时，先阅读[变基和恢复](rebase.md)。

界面和使用指南跟随 VS Code 的显示语言。中文环境显示中文，其他语言环境回退到英文。

[快捷键和命令](shortcuts.md) · [设置](settings.md) · [常见问题](faq.md)
