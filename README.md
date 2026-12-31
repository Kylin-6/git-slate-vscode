# GitSlate for VS Code

[English](README.en.md) · [安装](https://marketplace.visualstudio.com/items?itemName=Kylin6.git-slate) · [快速入门](docs/getting-started.md) · [设置](docs/settings.md) · [0.11.0 更新记录](CHANGELOG.md)

GitSlate 把提交、差异和历史放在 VS Code 里。可以按任务整理变更，拆开同一文件里的两处修改，再从一行代码找到引入它的提交。

## 先提交修复，文档留到下一次

下图中有 4 个文件发生变化。把实现和测试移入 `Cache policy`，检查两处差异后提交这两个文件。README 和缓存文档仍在默认列表里。

![GitSlate 的 Cache policy 列表选中两个文件，右侧差异突出显示缓存过期逻辑](docs/images/changes.png)

1. 在扩展视图搜索 `Kylin6.git-slate` 并安装。需要 VS Code 1.85 或更高版本，以及可用的 Git 命令行。
2. 打开 Git 仓库，单击活动栏中的 **GitSlate**。单击文件看差异，展开文件看代码块。
3. 核对当前列表和勾选项，输入说明后按 `Ctrl+Enter`，macOS 也可用 `⌘+Enter`。习惯 `git add` 的用户可在提交框旁切换到暂存区模式。

## 从一行代码追溯到提交

在编辑器里选中代码，打开侧栏的**透视**，查看行历史、作者和文件版本。按 `Alt+Shift+G` 打开 Git 日志，按提交说明、作者、路径或日期筛选。按住 `Ctrl` 或 `⌘` 选两条提交即可比较。

![Git 日志左侧列出分支，中间显示提交图，右侧展示提交说明、父提交和四个改动文件](docs/images/log.png)

## 常用操作

| 想做什么 | 入口 |
| --- | --- |
| 组织多个任务，分别保留提交草稿 | [变更列表与部分提交](docs/changelists.md) |
| 暂存几行代码，连续查看多文件差异 | `Alt+Shift+D` · [差异查看器](docs/diff.md) |
| 查找分支独有的提交，对比两个版本 | [提交图与历史搜索](docs/git-log.md) |
| 找到一行代码的作者，查看上一个版本 | [Blame、CodeLens 和热力图](docs/blame.md) |
| 把一部分改动带到另一条分支 | [搁置架、贮藏与补丁](docs/shelves.md) |
| 整理本地提交，出错时找回变基前的代码 | [交互式变基与恢复](docs/rebase.md) |
| 切换分支或工作树 | `Alt+Shift+B` 或 `Alt+Shift+W` · [快捷键和命令](docs/shortcuts.md) |
| 改侧栏顺序、减少动画或启用大仓库模式 | [设置与配置迁移](docs/settings.md) |

执行 **GitSlate: 打开使用指南** 可离线阅读。界面跟随 VS Code 显示语言，支持中文和英文。

[常见问题](docs/faq.md) · [下载 VSIX](https://github.com/Kylin-6/git-slate-vscode/releases) · [反馈问题](https://github.com/Kylin-6/git-slate-vscode/issues) · [参与开发](CONTRIBUTING.md) · [MIT](LICENSE)
