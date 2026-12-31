# 常见问题

[快速入门](getting-started.md) · [English](en/faq.md)

## 侧栏找不到仓库或刚保存的文件

在目标文件夹的终端中运行 `git --version` 和 `git status --short`。若找不到 Git，在 GitSlate 设置中搜索 `git.path`，指定可执行文件并测试。多仓库工作区请先核对侧栏选择的仓库和分支，再执行 **GitSlate: 刷新**。

如果只有某个文件缺失，运行 `git check-ignore -v -- path/to/file` 检查忽略规则，并查看其他变更列表和「未跟踪文件」。只有已跟踪、无冲突的普通文本修改才提供侧栏代码块预览。关闭 `gitslate.autoRefresh.enabled` 后需要手动刷新。

## 提交时没有运行仓库钩子，或者多提交了几行

[勾选模式](changelists.md)按所选文件或已分配的代码块创建提交。勾选整文件也会包含其中未暂存的修改。依赖 Git 提交钩子或只想提交 `git add` 的内容时，请切换到暂存区模式，先用 `git diff --cached` 检查。已经提交的内容可在日志中核对。

## 导入设置失败，或改了值却没生效

确认文件是[设置指南](settings.md)中的标准 JSON 格式。完整的 VS Code `settings.json` 通常含有其他扩展的键或注释，不能直接导入。Git 路径要单独设置。用户值被覆盖时，切到工作区范围并检查**已修改**。切换 VS Code 显示语言后，按 VS Code 的提示重启窗口。

## 大仓库打开日志慢，或想减少界面动态效果

开启 `gitslate.performance.largeRepository`，重新打开日志。日志和时间线会每次加载更少记录，日志不再单独统计提交总数。可再按分支、日期或路径筛选。减少 `gitslate.sidebar.hunkPreviewLines` 可缩短侧栏预览，关闭 `gitslate.appearance.animations` 可停用过渡动画。

本地自动刷新和远程定时抓取相互独立。`gitslate.sync.autoFetchIntervalMinutes` 默认为 `0`。设置为正数后，定时抓取会访问远端，不会执行拉取。网络或凭据问题可通过手动抓取查看。

## 为什么清理预览里有些分支不能选

只清理已合并到当前提交的本地分支。当前分支、其他工作树占用的分支、符号引用、已知远程默认分支的同名本地分支和受保护分支均会保留。

内置保护忽略大小写，覆盖 `main`、`master`、`develop`、`development`、`dev`、`trunk`、`production`、`prod`、`stable`、`release`、`releases` 及其 `/` 子分支。额外规则区分大小写，可用 `integration` 或 `hotfix/*`。`gone` 只预选可清理且上游已消失的分支。确认后会重新检查状态并使用 `git branch -d`，Git 仍可拒绝删除。

## 工作树或子模块的文件和预期不同

- 新工作树默认尝试从当前工作树复制 `.clangd`、`compile_commands.json`、`.env`。创建前核对 `gitslate.worktree.copyIgnoredFiles`，使用仓库内的相对路径，填 `[]` 可停用复制。未提交的源码改动可通过[搁置架](shelves.md)转移。
- 执行 **GitSlate: 管理子模块**。初始化或更新会检出父仓库记录的提交，通常处于分离 HEAD。先处理子模块内的未提交改动或冲突，再更新。同步地址只把 `.gitmodules` 中的地址写入本地配置。需要留在原窗口时关闭 `gitslate.submodules.openInNewWindow`。

## 还需要帮助

[提交反馈](https://github.com/Kylin-6/git-slate-vscode/issues)时请附上 GitSlate、VS Code 和 Git 版本、操作系统、复现步骤、预期与实际结果。粘贴日志和截图前遮盖令牌、本地路径及私有仓库信息。

[快捷键和命令](shortcuts.md) · [设置](settings.md)
