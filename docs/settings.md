# 设置与配置迁移

[快速入门](getting-started.md) · [English](en/settings.md)

执行 **GitSlate: 打开设置**。从**常用设置**开始，或在**全部设置**里搜索名称、关键词或配置键，如 `rowHeight`。日志行、差异和行内 Blame 有示例预览。

![GitSlate 设置中的分类、搜索框和实时预览](images/settings.png)

## 先选范围，再改值

- **用户**适用于当前 VS Code 配置文件。**当前工作区**覆盖对应的用户设置。未打开文件夹时只能选择用户范围。
- 单击**已修改**，只查看当前范围显式写入的设置。值与默认值相同也可能出现在这里。看到「工作区已覆盖」时，切到工作区查看实际覆盖项。
- **重置**只清除当前范围中的这一项。批量恢复默认会清除该范围的全部 GitSlate 自定义值，包括被分类或搜索隐藏的项目。工作区值清除后会继承用户值。
- 面板与 VS Code 设置同步。也可用顶部的 JSON 按钮直接编辑对应范围的 `settings.json`。

## 迁移配置

1. 在来源范围点**导出**。文件只包含这个范围的显式设置。分享前检查模板、路径、工单链接中的私有信息。
2. 在目标环境选择范围，点**导入**，选择 JSON 文件。核对确认框中的配置键、值和目标范围。
3. 确认后只覆盖文件列出的配置。再次用**已修改**检查结果。若工作区已有同名设置，导入用户范围不会改变该工作区的有效值。

可单独保存下方任一示例并导入。文件必须是标准 JSON 对象，使用完整的 `gitslate.` 键名，不支持注释或尾逗号。未知键、无效值和 `gitslate.git.path` 会在写入前被拒绝。Git 路径只在本机设置，导出会跳过它。列表项请去掉首尾空格和重复值。

### 大仓库与小窗口

```json
{
  "gitslate.performance.largeRepository": true,
  "gitslate.appearance.animations": false,
  "gitslate.appearance.compact": true,
  "gitslate.log.rowHeight": 22,
  "gitslate.sidebar.hunkPreviewLines": 6
}
```

### 共用任务列表、提交模板和工单链接

先创建 `Cache policy` 列表。将示例域名换成团队的工单地址后，`MAP-42` 会链接到对应页面。JSON 中的 `\\d` 表示正则里的 `\d`。

```json
{
  "gitslate.commit.defaultList": "Cache policy",
  "gitslate.commit.template": "fix: \n\nRefs: MAP-",
  "gitslate.commit.wrapColumn": 72,
  "gitslate.autolinks": [
    "MAP-(\\d+) => https://issues.example.com/MAP-$1"
  ],
  "gitslate.branches.protectedPatterns": [
    "hotfix/*",
    "integration"
  ],
  "gitslate.branches.cleanupSelection": "manual"
}
```

## 提交与变更

| 配置键 | 默认值（JSON） | 用途和取值 |
| --- | --- | --- |
| `gitslate.commitMode` | `"changelist"` | `changelist` 提交勾选项，`staged` 提交索引中的全部改动。 |
| `gitslate.commit.wrapColumn` | `0` | 提交时按指定列宽换行正文（0 关闭，20–120 列），保留标题、尾注和代码块。 |
| `gitslate.autolinks` | `[]` | 最多 20 条 `正则 => HTTPS 地址` 规则。`$0` 是整个匹配，`$1` 是第一捕获组。 |
| `gitslate.commit.template` | `""` | 非空时，单击提交框旁的模板按钮把这段文本插入光标处，保留已有草稿。 |
| `gitslate.commit.defaultList` | `""` | 打开仓库时优先选用已存在的同名列表。留空时记住上次选择，文件归属保持不变。 |

## 侧边栏

| 配置键 | 默认值（JSON） | 用途和取值 |
| --- | --- | --- |
| `gitslate.sidebar.defaultViewMode` | `"flat"` | `flat` 平铺文件，`tree` 按目录展示。 |
| `gitslate.sidebar.activityBadge` | `"all"` | `all` 统计所有仓库，`active` 仅当前仓库，`off` 关闭角标。 |
| `gitslate.sidebar.showInspectTab` | `true` | 显示「变更 / 透视」切换栏。 |
| `gitslate.sidebar.showWorktrees` | `true` | 在侧边栏显示「工作树」分组。 |
| `gitslate.sidebar.showStashes` | `true` | 在侧边栏显示「贮藏」分组。 |
| `gitslate.sidebar.showBranches` | `true` | 在侧边栏显示「分支」分组。 |
| `gitslate.sidebar.showTimeline` | `true` | 在侧边栏显示「时间线」紧凑提交图面板。 |
| `gitslate.sidebar.hunkPreviewLines` | `12` | 展开文件时每个代码块最多显示的增删行数。完整差异仍可单独打开。 1–60 |
| `gitslate.sidebar.showShelves` | `true` | 在侧边栏显示搁置架，可单独控制它和 Git 贮藏的可见性。 |
| `gitslate.sidebar.showSubmodules` | `true` | 检测到 .gitmodules 时显示子模块分组。隐藏后仍可从命令面板管理。 |
| `gitslate.sidebar.sectionOrder` | `["worktrees","submodules","shelves","stashes","branches"]` | 分组顺序。导入时请列出默认值中的五个分组，每个仅一次。变更和时间线的位置固定。 |
| `gitslate.sidebar.collapsedSections` | `["submodules","shelves","branches"]` | 默认折叠的分组，使用上方分组 ID 的任意子集。单击标题可临时切换。 |

## Git 日志

| 配置键 | 默认值（JSON） | 用途和取值 |
| --- | --- | --- |
| `gitslate.timeline.defaultScope` | `"auto"` | `auto` 在分支落后时加入上游提交，`current` 仅当前分支，`all` 显示所有分支。 |
| `gitslate.graph.colorTheme` | `"adaptive"` | 侧边栏时间线与三栏 Git 日志共用的分支轨道与徽章配色主题。 `adaptive`、`slate`、`tokyo`、`catppuccin`、`nord`、`gruvbox`、`cyberpunk`、`sakura` |
| `gitslate.graph.pinnedBranches` | `["main","master","develop"]` | 按优先级填写分支名，最多 6 个。时间线和提交图共用，清空后自动分配轨道。 |
| `gitslate.log.foldLinearHistory` | `false` | 打开日志时折叠无分叉的连续提交。可在提交图选项中临时展开。 |
| `gitslate.log.excludedBranches` | `[]` | 只在全部分支视图排除独有的提交。填写本地分支名或完整引用，例如 refs/remotes/origin/test。 |
| `gitslate.log.rowHeight` | `24` | 20–40 像素，提交图和键盘定位同步调整。 |
| `gitslate.log.columns` | `["refs","author","date"]` | 可选 `hash`、`refs`、`author`、`date`。提交标题始终可见。 |

## 编辑器增强

| 配置键 | 默认值（JSON） | 用途和取值 |
| --- | --- | --- |
| `gitslate.inlineBlame.hoverDelay` | `0` | 0–2000 毫秒，在 VS Code 的悬停延迟之后额外等待。移开光标会取消请求。 |
| `gitslate.editor.heatmapMode` | `"age"` | 打开热力图选择器时优先显示的着色方式。 `age`、`author`、`commit` |
| `gitslate.inlineBlame.enabled` | `true` | 在当前光标行尾显示行内 Git Blame 信息。 |
| `gitslate.inlineBlame.hoverDiff` | `true` | 悬停当前行时按需显示代码差异和词级变化。 |
| `gitslate.codeLens.enabled` | `false` | 在函数与类型上方显示最近修改和贡献者，点击查看历史。 |
| `gitslate.inlineBlame.format` | `"full"` | 行内 Git Blame 显示的内容字段组合。 `full`、`hashFull`、`compact`、`authorOnly`、`summaryOnly` |
| `gitslate.inlineBlame.dateFormat` | `"short"` | 行内 Git Blame 的日期显示格式。 `short`、`relative`、`iso` |
| `gitslate.inlineBlame.maxSummaryLength` | `64` | 行内 Blame 提交摘要的最大显示字符数（20–160）。 |
| `gitslate.inlineBlame.showUncommitted` | `true` | 在存在未提交更改的行尾显示「你 · 未提交的更改」提示。 |
| `gitslate.inlineBlame.hideOnEmptyLines` | `false` | 光标停在空行或仅含空白字符的行时隐藏行内 Blame。 |
| `gitslate.inlineBlame.fontStyle` | `"normal"` | 行内 Git Blame 的文字样式（常规或斜体）。 `normal`、`italic` |
| `gitslate.inlineBlame.opacity` | `100` | 行内 Git Blame 文字的不透明度（20%–100%）。 |
| `gitslate.inlineBlame.marginCh` | `4` | 行内 Git Blame 距离行尾代码的留白间距（2–16 个字符宽）。 |

## 差异查看器

| 配置键 | 默认值（JSON） | 用途和取值 |
| --- | --- | --- |
| `gitslate.diff.contextLines` | `3` | 设置每个差异块前后显示的未更改行数。侧栏代码块分组保持不变。 1–30 |
| `gitslate.diff.wordHighlight` | `true` | 在对应的删除和新增行中突出改变的单词或字符。 |
| `gitslate.diff.wrapLines` | `true` | 在统一和并排视图中折行显示长代码，文件内容保持不变。 |
| `gitslate.diff.defaultScope` | `"single"` | 打开差异查看器时的默认浏览模式。 `single`、`all` |
| `gitslate.diff.defaultLayout` | `"unified"` | Combined Diff 默认布局（统一视图或并排对比）。 `unified`、`split` |
| `gitslate.diff.ignoreWhitespace` | `false` | 计算与渲染差异时忽略空白字符变化（-w）。 |
| `gitslate.diff.maxFileSizeKB` | `512` | 单文件 Diff 自动降级保护阈值（KB）。 64–4096 |

## 分支管理

| 配置键 | 默认值（JSON） | 用途和取值 |
| --- | --- | --- |
| `gitslate.branches.protectedPatterns` | `[]` | 清理时额外保留的本地分支名或以 `/*` 结尾的前缀，如 `hotfix/*`。内置保护始终生效。 |
| `gitslate.branches.cleanupSelection` | `"merged"` | 预选所有可清理分支 `merged`，仅预选上游已消失的候选 `gone`，或手动勾选 `manual`。均须确认。 |

## 同步与工作树

| 配置键 | 默认值（JSON） | 用途和取值 |
| --- | --- | --- |
| `gitslate.submodules.openInNewWindow` | `true` | 关闭后使用当前 VS Code 窗口打开子模块。 |
| `gitslate.sync.pullStrategy` | `"default"` | `default` 沿用 Git 配置，`rebase` 变基，`ff-only` 仅允许快进。 |
| `gitslate.sync.autoFetchIntervalMinutes` | `0` | 后台定时抓取远程（git fetch）的间隔分钟数（0 为关闭）。 0–120 |
| `gitslate.worktree.copyIgnoredFiles` | `[".clangd","compile_commands.json",".env"]` | 新建工作树时尝试复制这些相对路径。若 `.env` 中含有凭据，可将其移出列表。 |

## 外观与性能

| 配置键 | 默认值（JSON） | 用途和取值 |
| --- | --- | --- |
| `gitslate.appearance.compact` | `false` | 减小侧边栏和设置面板的行距，适合较小窗口。日志行高可以单独调整。 |
| `gitslate.appearance.animations` | `true` | 控制 GitSlate 面板中的过渡和动画，同时尊重系统的减少动态效果偏好。 |
| `gitslate.performance.largeRepository` | `false` | 减小日志和时间线的分页大小，跳过日志总数统计，降低首次加载成本。 |
| `gitslate.statusBar.showWorktree` | `true` | 在底部状态栏显示 GitSlate 工作树切换入口。 |
| `gitslate.statusBar.showDiff` | `true` | 在底部状态栏显示 GitSlate 合并差异入口。 |
| `gitslate.statusBar.showLog` | `true` | 在底部状态栏显示 GitSlate Git 日志入口。 |
| `gitslate.autoRefresh.enabled` | `true` | 启用工作区文件实时监听与自动刷新。 |
| `gitslate.git.path` | `""` | 指定 Git 可执行文件路径。留空使用系统 PATH。此项不参与导入和导出。 |

[快捷键和命令](shortcuts.md) · [常见问题](faq.md)
