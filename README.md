# GitSlate for VS Code

[![CI](https://github.com/Kylin-6/git-slate-vscode/actions/workflows/ci.yml/badge.svg)](https://github.com/Kylin-6/git-slate-vscode/actions/workflows/ci.yml)
[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/Kylin6.git-slate?label=VS%20Code%20Marketplace&logo=visual-studio-code)](https://marketplace.visualstudio.com/items?itemName=Kylin6.git-slate)
[![Release](https://img.shields.io/github/v/release/Kylin-6/git-slate-vscode?label=release)](https://github.com/Kylin-6/git-slate-vscode/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

轻量、完全免费、原生适配当前 VS Code 主题的高信息密度一体化 Git 工作台。  
纯 TypeScript + Preact + 系统 `git` CLI 驱动，无重型后台服务、无付费墙，开箱即用。

---

## 核心特性

### 1. 左侧边栏：提交、变更、工作树与贮藏
- **按任务提交**。在顶栏「更多」中新建变更列表，拖动文件到列表，或右键选择「移至变更列表」。每个列表单独保存草稿和修改上次提交的选项。提交只包含当前列表勾选的改动，其他文件的暂存内容保留。切回暂存区模式可按 Git 索引提交。
- **拆分同一文件**。展开已修改的文本文件，可预览、暂存、取消暂存、搁置、丢弃或导出单个代码块。先取消文件的暂存，再将不同代码块移到不同列表。代码块内容或上下文有歧义时会停止操作，右键文件取消拆分后可重新分配。
- **贮藏列表**。列表菜单可导出勾选项或整个列表的补丁，也可将整个列表连同未跟踪文件一起贮藏。含拆分文件的列表要求所选文件都未暂存，且本机 Git 支持 `git stash push --staged`。
- **高信息密度变更列表**：批量统计每个文件的 `+N -M` 增删行数（单次 `git diff --numstat -z`），支持平铺列表 / 折叠目录树切换、文件图标、右键快捷操作（打开差异、打开源文件、查看文件历史、丢弃、加入 `.gitignore`）。
- **智能分支同步与一键撤销**：顶部自动识别分支状态（未推送显示发布图标，落后/领先显示 `↑N` / `↓M`）；底部固定提交区支持草稿自动保存、`Ctrl+Enter` 提交、`Amend`，以及最近一次提交的一键无损软撤销（`git reset --soft HEAD~1`）。
- **冲突流感知**：自动检测真实 `.git` 目录（兼容 Worktree）下的 `Merge`、`Rebase`、`Cherry-pick`、`Revert` 中断状态，在侧边栏顶部置顶显示状态条（继续 / 跳过 / 中止）与冲突文件列表，点击直接调用 VS Code 原生三路合并编辑器。
- **工作树 & 贮藏管理**：直接展示主工作树及各链接工作树的变更数与 `已合并` 标签（基于 `git branch --merged`），支持当前窗口/新窗口打开、新建、移除、清理，以及 Stash 的查看、应用、弹出与删除。
- **侧边栏紧凑时间线**：位于提交区上方的可折叠、可拖拽调高提交图，支持 `自动 / 全部 / 指定分支` 范围切换、当前分支与基线色彩分层、双击或悬停一键打开提交差异与完整 Git 日志，以及全套右键操作。

#### 在不同分支间移交部分改动

1. 在勾选模式下右键文件、展开单个代码块，或打开列表菜单，选择搁置。文件同时包含已暂存和未暂存的改动时，可只搁置未暂存的代码块。
2. 切换分支，展开「搁置架」。单击记录查看原始差异，或选择「与当前工作区比较」查看这批文件在当前分支的差异。
3. 选择文件恢复到工作区。恢复的内容处于未暂存状态。部分恢复始终保留完整副本，全部恢复成功后可选择删除副本。补丁不能干净应用时会停止。

搁置记录保存在本地仓库的 `refs/gitslate/shelves/`，同一仓库的工作树可访问。可导出 `.patch` 或 `.diff` 跨仓库传递。执行「GitSlate: 导入 Git 补丁」时，先检查能否应用并预览文件统计，确认后写入工作区。

#### 分支和子模块

- 「GitSlate: 预览并清理已合并分支」基于本地引用标记上游已消失的分支。默认勾选已合并到当前 HEAD 的候选项，保护当前分支、常用主分支、远程默认分支、未合并分支和其他工作树占用的分支。确认后再次检查，只执行本地 `git branch -d`。
- 展开「子模块」查看当前版本和父仓库索引记录的版本，或执行「GitSlate: 管理子模块」添加 HTTPS 或 SSH 仓库、同步地址、初始化、更新或在新窗口打开。更新会检出父仓库记录的版本，存在本地改动或冲突时会停止。

### 2. 独立标签页 / 独立窗口：三栏 Git 日志
- **自由分屏与副屏常驻**：以编辑区独立 `WebviewPanel` 标签页打开，支持拖出成独立浮动窗口；开启 `retainContextWhenHidden` 与状态序列化，切换标签零重载。
- **左栏 — 分支与标签树**：实时搜索过滤，当前分支置顶，其余按 `/` 自动折叠分组（如 `feat/`、`fix/`），并展示 `↑N ↓M` 追踪计数、标签与贮藏右键操作。
- **中栏 — 4 维筛选与虚拟滚动 DAG**：单行扁平筛选栏支持按 **说明或短提交号、分支、作者、日期、路径** 实时筛选；彩色贝塞尔轨道 DAG 配合虚拟滚动与触底无感续载，10,000+ 提交流畅不掉帧；提交标题左边缘完全齐平，分支/远程徽章自动合并并靠右对齐。
- **右栏 — 流式详情与双提交对比**：提交短号一键复制、长正文折叠展开、单行作者与精确/相对时间、可点击跳转的 `父提交` 与 `所在分支`、完整改动文件清单及 5 格绿红比例 Diffstat 小方块；支持 `Ctrl+单击` 任意两个提交直接对比差异，以及全套右键操作（`Checkout`、新建分支、`Cherry-pick`、`Revert`、`Reset Soft/Mixed/Hard`、创建标签、与工作区对比）。

- 分屏时，日志会根据宽度自动调整布局。中等宽度下可以切换「分支」和「提交」，右侧保留详情。更窄时可用顶部的「分支」「提交」「详情」切换单栏视图。
- **阅读提交图**。`main`、`master`、`develop` 优先固定轨道，分支颜色按名称分配。单击分支徽章高亮已加载的可达历史。在「提交图选项」里可折叠连续直线历史，或从全部分支中排除指定分支独有的提交。
- **批量操作**。`Shift+单击` 连选，`Ctrl+单击`（macOS 用 `Cmd`）增减选中项。两条提交仍可直接对比。打开「批量操作」可复制完整提交号或说明、查看累计变更、导出补丁，或预览并执行 Cherry-pick、Revert 和合并提交。跳选时仅累计所选提交，缺少依赖时会提示。
- **单文件拣选**。在普通提交的详情文件列表里选择「拣选此文件的改动并暂存」。确认后只应用该文件在这次提交中的改动，供你检查后自行提交。
- **交互式变基**。右键当前分支的提交，选择「从此提交开始交互式变基」。范围包括所选提交到 HEAD，按从旧到新排列。拖动手柄或用箭头排序，选择 Pick、Reword、Squash、Fixup 或 Drop，预览提交顺序与说明，确认后执行。
- **修正历史提交**。先暂存要修正的改动，再右键目标提交选择「修正此提交」。Fixup 与 Squash 都会用全部已暂存内容创建新提交，未暂存的内容保留在工作区。可以随后预览自动合并，标题有歧义时请手动调整顺序。

交互式变基要求当前分支的线性历史，合并为一个提交要求连续选中。批量拣选按从旧到新执行，回滚按从新到旧执行，均要求已跟踪文件干净且不含合并提交。变基前若有改动，可选择自动贮藏已跟踪文件，在结束或中止时恢复。未跟踪文件留在原处，恢复后的暂存状态可能变化。若恢复时发生冲突，请先检查工作区和贮藏列表。

变基和批量拣选、回滚前会在 `refs/gitslate/backup/` 下保存原 HEAD，不会自动推送。发生冲突时可在侧栏继续或中止。在日志「提交图选项」中选择「从历史恢复点创建分支」，或从命令面板执行同名命令，可从操作前的提交创建新分支，当前分支和工作区保持不变。

### 3. 高性能 Diff 查看器（单文件即时切换 / 合并差异）
- **点哪到哪，零延迟切换**：默认「单文件」模式，点击左侧文件目录瞬间切换无滑动卡顿，支持 `[` / `]` 或 `Alt+↑` / `Alt+↓` 翻页；随时可切换为「全部」连续浏览模式。
- 窄窗口中，点击左上角的目录按钮选择文件，选好后会自动回到代码。同一文件的差异刷新时会保留滚动位置。
- **实时同步当前 VS Code 主题语法高亮**：自动解析当前激活的 VS Code 主题（含社区主题与 `editor.tokenColorCustomizations`）TextMate Token 配色并实时热更新；支持 27 种常见语言（C/C++、CMake、Python、TypeScript/JS、Rust、Go、Lua、YAML、JSON、ARM 汇编、Shell、Markdown 等）。
- **精细化操作与性能保护**：支持统一视图 / 并排对比、词级（Word-level）高亮与语法高亮合并渲染、`WeakMap` 按需懒缓存；支持 **Hunk 级与单行级**（点击 `+`/`-` 列支持 `Shift` 多选）暂存、取消暂存与丢弃，双击行号跳转源码精确行；大文件与二进制自动降级保护。

### 4. 零延迟行内 Blame（Inline Blame）
- 光标所在行行尾淡灰显示 `作者, 11月27日 · 提交摘要`（未提交改动显示 `你 · 未提交的更改`）。
- 按文件内存缓存 `git blame --incremental`，仅在保存或 `HEAD` 变更时刷新，上下切行 **0 ms 响应**。
- 悬停卡片提供一键操作：**查看此次提交差异**、**在 Git 日志中定位**、**复制提交号**。

- **悬停差异**。悬停光标行可查看提交信息、该行修改前后的代码和变化的词。点击短提交号可复制完整提交号，点击「上一版本」可从该行对应的提交开始回溯。过大的补丁会跳过悬停预览。
- **文件标注与热力图**。编辑器右键 → GitSlate，切换全文件归属标注，或按修改时间、作者、提交着色。选择某行可突出显示同一提交的代码。标注只绘制当前可见区域。
- **函数 CodeLens**。启用后，在语言扩展提供的函数、方法和类型上方显示当前行归属中最近的修改与贡献者数。点击可查看选区历史、作者行数、提交差异或日志。
- **版本与工作树对比**。在编辑器标题栏连续切换相邻的文件版本，或右键 → GitSlate，选择分支、标签、提交或另一工作树中的同路径文件进行比较。
- **引用和分享**。在日志、透视和行内标注中打开 `#123`、`PR #123` 或 `!123`。右键 → GitSlate 可复制代码选区的分支链接、固定到 HEAD 的永久链接或 Markdown 链接。支持 GitHub、GitLab、Gitee 公共站点的 `origin`。请先推送对应提交，确保协作者能访问。

### 5. 状态栏、Worktree 与自研设置面板
- 底部状态栏提供紧凑入口（不与 VS Code 自带分支项重复）：`工作树 v`、`合并差异 / N 个改动`、`Git 日志`，三项均可在设置中单独开关。
- 新建 Worktree 时可自动从当前工作树复制本地忽略文件（默认 `.clangd`、`compile_commands.json`、`.env`），开箱即用。
- 点击侧边栏顶栏齿轮图标即可打开 **GitSlate 自研设置面板**：支持全局（用户）/ 当前工作区切换、实时搜索、与 `settings.json` 双向同步，内置 **8 套分支图配色主题**（含实时迷你分支图预览）及 Git 可执行路径一键检测。

---

## 安装

### 方式一：VS Code 扩展商店
在 VS Code 扩展视图中搜索 **`GitSlate`**（`Kylin6.git-slate`）即可安装。

### 方式二：从 GitHub Releases 下载 `.vsix` 安装
前往 [GitHub Releases](https://github.com/Kylin-6/git-slate-vscode/releases) 下载最新 `git-slate-*.vsix`，然后执行：

```bash
# 安装到默认配置文件
code --install-extension git-slate-0.10.0.vsix

# 若使用自定义 VS Code Profile
code --profile "你的配置文件名" --install-extension git-slate-0.10.0.vsix
```

安装完成后在 VS Code 中执行一次 **Developer: Reload Window** 即可生效。

---

## 快捷键

| 功能 | Windows / Linux | macOS |
| --- | --- | --- |
| 上一文件版本 / 下一文件版本 | `Alt+,` / `Alt+.` | `Option+,` / `Option+.` |
| 选择文件历史版本 | `Alt+Shift+,` | `Option+Shift+,` |
| 退出历史导航或关闭标注 | `Esc` | `Esc` |
| 打开独立窗口 Git 日志 | `Alt+Shift+G` | `Option+Shift+G` |
| 打开合并差异 (Diff) | `Alt+Shift+D` | `Option+Shift+D` |
| 切换 / 新建分支 | `Alt+Shift+B` | `Option+Shift+B` |
| 切换 / 管理工作树 | `Alt+Shift+W` | `Option+Shift+W` |
| Diff 视图切换上 / 下一个文件 | `[` / `]` 或 `Alt+↑` / `Alt+↓` | `[` / `]` 或 `Option+↑` / `Option+↓` |
| Git 日志切换焦点 / 打开差异 / 双提交对比 | `Tab` / `Enter` / `Ctrl+单击` | `Tab` / `Enter` / `Cmd+单击` |

> 其余命令（如「查看文件历史」「切换行内 Blame」「贮藏当前更改」等）可通过右键菜单、命令面板调用，或在 VS Code 的「键盘快捷方式」中搜索 `GitSlate` 自定义绑定。

---

## 配置项

点击侧边栏顶栏齿轮图标 **⚙**（或执行 `GitSlate: 打开设置`）即可在自研设置面板中可视化配置，并与 VS Code 原生 `settings.json` 双向同步：

| 配置项 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `gitslate.commitMode` | `"changelist" \| "staged"` | `"changelist"` | 侧边栏提交模式：勾选局部提交（不污染原暂存区）或传统暂存区模式 |
| `gitslate.commit.wrapColumn` | `number` | `0` | 提交正文自动换行，`0` 关闭，启用时为 20–120 列。保留标题、代码围栏和尾注，中文按两列计。点击提交区换行按钮可预览到草稿 |
| `gitslate.autolinks` | `string[]` | `[]` | 在编辑器悬停、日志和透视中为工单标识添加 HTTPS 链接，最多 20 条规则 |
| `gitslate.sidebar.defaultViewMode` | `"flat" \| "tree"` | `"flat"` | 变更列表默认展示方式（平铺列表或折叠目录树） |
| `gitslate.sidebar.activityBadge` | `"all" \| "active" \| "off"` | `"all"` | 活动栏图标未提交数量角标统计方式 |
| `gitslate.timeline.defaultScope` | `"auto" \| "all" \| "current"` | `"auto"` | 侧边栏时间线默认分支范围 |
| `gitslate.graph.colorTheme` | `string` | `"adaptive"` | 分支图配色主题（8 套内置主题：`adaptive` / `slate` / `tokyo` / `catppuccin` / `nord` / `gruvbox` / `cyberpunk` / `sakura`） |
| `gitslate.inlineBlame.enabled` | `boolean` | `true` | 是否在当前光标行尾显示行内 Git Blame |
| `gitslate.inlineBlame.hoverDiff` | `boolean` | `true` | 悬停光标行时按需预览差异 |
| `gitslate.codeLens.enabled` | `boolean` | `false` | 显示函数、类和结构体的 Git 信息 |
| `gitslate.inlineBlame.dateFormat` | `"short" \| "relative" \| "iso"` | `"short"` | 行内 Blame 日期显示格式 |
| `gitslate.inlineBlame.maxSummaryLength` | `number` | `64` | 行内 Blame 提交摘要最大显示长度（`20`–`160`） |
| `gitslate.diff.defaultScope` | `"single" \| "all"` | `"single"` | 合并差异默认浏览模式（单文件即时切换或全部连续滚动） |
| `gitslate.diff.defaultLayout` | `"unified" \| "split"` | `"unified"` | Diff 查看器默认布局（统一视图或并排对比） |
| `gitslate.diff.ignoreWhitespace` | `boolean` | `false` | 计算差异时忽略空白字符变化（`-w`） |
| `gitslate.diff.maxFileSizeKB` | `number` | `512` | 单文件 Diff 自动降级保护阈值（KB，范围 `64`–`4096`） |
| `gitslate.sync.pullStrategy` | `"default" \| "rebase" \| "ff-only"` | `"default"` | 点击拉取（Pull）时的合并策略 |
| `gitslate.sync.autoFetchIntervalMinutes` | `number` | `0` | 后台定时 `git fetch` 间隔分钟数（`0` 为关闭） |
| `gitslate.worktree.copyIgnoredFiles` | `string[]` | `[".clangd", "compile_commands.json", ".env"]` | 新建 Worktree 时自动复制的本地忽略文件列表 |
| `gitslate.statusBar.showWorktree` | `boolean` | `true` | 是否在状态栏显示「工作树」入口 |
| `gitslate.statusBar.showDiff` | `boolean` | `true` | 是否在状态栏显示「合并差异」入口 |
| `gitslate.statusBar.showLog` | `boolean` | `true` | 是否在状态栏显示「Git 日志」入口 |
| `gitslate.autoRefresh.enabled` | `boolean` | `true` | 是否开启工作区文件实时监听与自动刷新 |
| `gitslate.git.path` | `string` | `""` | 自定义 `git` 可执行文件路径（留空使用系统 `PATH`） |

### 自定义工单链接

例如在 `settings.json` 中加入以下配置，`TASK-123` 将指向 `https://example.org/tickets/123`。

```json
{
  "gitslate.autolinks": ["TASK-(\\d+) => https://example.org/tickets/$1"],
  "gitslate.commit.wrapColumn": 72
}
```

设置面板中直接填写 `TASK-(\d+) => https://example.org/tickets/$1`。`$0` 表示完整匹配，`$1`、`$2` 等表示捕获组。规则按短标识符匹配，地址需包含固定的 HTTPS 域名。支持字符类和简单捕获组，最多两个 `+`、`*` 或 `?` 量词，不支持分组重复、分支、反向引用或前后查找。

---

## 本地开发与构建

### 环境要求
- Node.js `>= 20`
- pnpm `>= 9`
- 系统已安装 `git` CLI

### 常用命令

```bash
pnpm install             # 安装依赖
pnpm run typecheck       # 扩展宿主与 Webview 双向 TypeScript 类型检查
pnpm run build           # 开发构建（含 sourcemap）
pnpm run build:prod      # 生产压缩构建
pnpm test                # 运行单元测试、性能基准与真实 Git 集成测试
pnpm run package         # 打包生成 .vsix 安装包
```

### 调试运行
使用 VS Code 打开本仓库后直接按 **`F5`**，会自动执行 `pnpm run build` 并启动 Extension Development Host 窗口。

---

## 架构概览

```text
├── src/
│   ├── extension.ts                # 扩展入口、状态栏与命令注册
│   ├── git/                        # 纯 git CLI 封装与解析（runner / status / log / dag / diff / blame / branch / worktree / conflict / operations）
│   ├── state/                      # 多仓库状态管理、.git 真实目录监听、Changelist 持久化
│   ├── features/                   # 行内 Blame、Worktree/分支 QuickPick、当前 VS Code 主题 Token 解析
│   ├── views/                      # 侧边栏、独立窗口 Git 日志、Diff 面板 Webview 宿主
│   └── shared/protocol.ts          # Extension Host <-> Webview 强类型 RPC 协议
├── webview-ui/src/
│   ├── commit/                     # 左侧边栏 UI（Preact）
│   ├── log/                        # 三栏 Git 日志与虚拟滚动 SVG DAG
│   ├── diff/                       # 单文件/合并 Diff 查看器、词级高亮与按需语法高亮
│   └── common/                     # RPC 封装、极简文件图标与 --vscode-* 主题样式
└── test/
    ├── unit/                       # status / diff / blame / dag / log / themeTokens / perf 单元测试
    └── integration/                # 真实临时 Git 仓库端到端工作流集成测试
```

---

## License

[MIT](./LICENSE)
