import { tr } from '../../../src/shared/i18n';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  ExtToSettingsWebviewMessage,
  SettingsWebviewMessage,
} from '../../../src/shared/protocol';
import {
  BRANCH_COLOR_THEMES,
  getBranchColorTheme,
  type BranchColorThemeId,
} from '../../../src/shared/branchThemes';
import { formatInlineBlameText, sampleFormattedDate } from '../../../src/shared/blameFormat';
import {
  DEFAULT_SETTINGS,
  listItemProblem,
  sanitizeSettingValue,
  LOG_COLUMNS,
  SIDEBAR_SECTIONS,
  type BlameDateFormat,
  type BlameDisplayFormat,
  type BlameFontStyle,
  type GitSlateSettings,
  type SettingKey,
  type SettingsPanelSnapshot,
  type SettingsScope,
} from '../../../src/shared/settings';
import { getVsCodeApi } from '../common/vscodeApi';

const vscode = getVsCodeApi<SettingsWebviewMessage>();

type CategoryId = 'all' | 'common' | 'commit' | 'sidebar' | 'log' | 'blame' | 'diff' | 'branch' | 'sync' | 'system';
const COMMON_SETTINGS = new Set<SettingKey>([
  'commitMode', 'commit.wrapColumn', 'sidebar.defaultViewMode', 'graph.colorTheme',
  'inlineBlame.enabled', 'codeLens.enabled', 'diff.defaultLayout', 'performance.largeRepository',
]);

interface CategoryMeta {
  id: Exclude<CategoryId, 'all' | 'common'>;
  title: string;
  subtitle: string;
  icon: string;
}

const CATEGORIES: readonly CategoryMeta[] = [
  {
    id: 'commit', title: tr('提交与变更'), icon: 'codicon-git-commit',
    subtitle: tr('选择提交范围，设置草稿模板和工单链接'),
  },
  {
    id: 'sidebar', title: tr('侧边栏'), icon: 'codicon-layout-sidebar-left',
    subtitle: tr('控制文件树、各分组的可见性、顺序与默认折叠状态'),
  },
  {
    id: 'log', title: tr('Git 日志'), icon: 'codicon-git-merge',
    subtitle: tr('设置日志字段、分支轨道和时间线范围'),
  },
  {
    id: 'blame',
    title: tr('编辑器增强'),
    subtitle: tr('调整行内 Blame、悬停差异、CodeLens 和热力图'),
    icon: 'codicon-comment',
  },
  {
    id: 'diff',
    title: tr('差异查看器'),
    subtitle: tr('合并差异浏览模式、布局、忽略空白字符与大文件保护阈值'),
    icon: 'codicon-diff-multiple',
  },
  {
    id: 'branch', title: tr('分支管理'), icon: 'codicon-git-branch',
    subtitle: tr('保护重要分支，设置清理预览的初始选择'),
  },
  {
    id: 'sync',
    title: tr('同步与工作树'),
    subtitle: tr('拉取合并策略、后台定时抓取与新建 Worktree 自动复制忽略文件'),
    icon: 'codicon-sync',
  },
  {
    id: 'system',
    title: tr('外观与性能'),
    subtitle: tr('调整界面密度、动画、大仓库加载和 Git 环境'),
    icon: 'codicon-tools',
  },
];

type SettingControlMeta =
  | { kind: 'boolean' }
  | { kind: 'text'; multiline: boolean }
  | { kind: 'order' | 'sections' | 'columns' }
  | { kind: 'enum'; options: ReadonlyArray<{ value: string; label: string; hint?: string }> }
  | {
      kind: 'number';
      min: number;
      max: number;
      step?: number;
      unit: string;
      presets?: ReadonlyArray<{ value: number; label: string }>;
    }
  | { kind: 'gitPath'; placeholder: string }
  | { kind: 'stringList'; placeholder: string }
  | { kind: 'branchTheme' };

interface SettingDefinition {
  key: SettingKey;
  category: Exclude<CategoryId, 'all' | 'common'>;
  title: string;
  description: string;
  keywords: string;
  control: SettingControlMeta;
}

const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  {
    key: 'commitMode',
    category: 'commit',
    title: tr('默认提交模式'),
    description: tr('勾选模式通过临时索引只提交选中文件，不污染原有暂存区；也可切换为传统 Staged / Unstaged 暂存区工作流。'),
    keywords: 'commit changelist staged 勾选 暂存区 提交',
    control: {
      kind: 'enum',
      options: [
        { value: 'changelist', label: tr('勾选模式 (Changelist)') },
        { value: 'staged', label: tr('传统暂存区') },
      ],
    },
  },
  {
    key: 'commit.wrapColumn',
    category: 'commit',
    title: tr('提交正文自动换行'),
    description: tr('提交时按指定列宽换行，标题、代码块和尾注保持原样。中文字符占两列。0 关闭，启用时最少 20 列。'),
    keywords: 'wrap commit message 提交 换行 正文',
    control: {
      kind: 'number', min: 0, max: 120, unit: tr('列'),
      presets: [{ value: 0, label: tr('已关闭') }, { value: 72, label: tr('72 列') }, { value: 80, label: tr('80 列') }],
    },
  },
  {
    key: 'autolinks',
    category: 'commit',
    title: tr('自定义工单链接'),
    description: tr('每项填写「正则 => HTTPS 地址」。$0 是完整匹配，$1 是第一捕获组。支持短标识符，最多 20 条规则。'),
    keywords: 'autolink jira issue regex 工单 正则 链接',
    control: { kind: 'stringList', placeholder: 'TASK-(\\d+) => https://example.org/tickets/$1' },
  },
  {
    key: 'sidebar.defaultViewMode',
    category: 'sidebar',
    title: tr('变更列表默认视图'),
    description: tr('控制侧边栏「更改」与「未跟踪文件」列表的展示形态，随时也可在顶栏一键切换。'),
    keywords: 'view flat tree 平铺 目录树 更改列表',
    control: {
      kind: 'enum',
      options: [
        { value: 'flat', label: tr('平铺列表') },
        { value: 'tree', label: tr('折叠目录树') },
      ],
    },
  },
  {
    key: 'sidebar.activityBadge',
    category: 'sidebar',
    title: tr('活动栏未提交数量角标'),
    description: tr('在左侧活动栏 GitSlate 图标上实时显示未提交文件数；多仓库工作区可选择统计全部仓库或仅统计当前选中仓库。'),
    keywords: 'badge activity bar icon 角标 数量 活动栏',
    control: {
      kind: 'enum',
      options: [
        { value: 'all', label: tr('全部仓库') },
        { value: 'active', label: tr('仅当前仓库') },
        { value: 'off', label: tr('已关闭') },
      ],
    },
  },
  {
    key: 'sidebar.showInspectTab',
    category: 'sidebar',
    title: tr('显示「变更 / 透视」顶部切换栏'),
    description: tr('控制侧边栏顶部的「变更」与「透视」标签切换栏（支持按 Tab 键切换）；关闭后仅保留提交与变更视图。'),
    keywords: 'sidebar inspect tab lens 透视 切换 标签页',
    control: { kind: 'boolean' },
  },
  {
    key: 'sidebar.showWorktrees',
    category: 'sidebar',
    title: tr('侧边栏显示「工作树」分组'),
    description: tr('在侧边栏更改列表下方展示当前仓库的工作树列表与快捷操作；不使用 Worktree 时可关闭释放空间。'),
    keywords: 'sidebar worktree 工作树 显示 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'sidebar.showStashes',
    category: 'sidebar',
    title: tr('侧边栏显示「贮藏」分组'),
    description: tr('在侧边栏展示 Stash 贮藏清单与新建/应用/弹出操作；关闭后仍可通过命令面板或 Git 日志管理贮藏。'),
    keywords: 'sidebar stash 贮藏 显示 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'sidebar.showBranches',
    category: 'sidebar',
    title: tr('侧边栏显示「分支」分组'),
    description: tr('在侧边栏展示本地与远程分支树；关闭后仍可点击顶部当前分支名快速切换分支。'),
    keywords: 'sidebar branch 分支 显示 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'sidebar.showTimeline',
    category: 'sidebar',
    title: tr('侧边栏显示「时间线」提交图'),
    description: tr('在提交区上方显示紧凑的分支提交时间线；关闭后上方变更列表将自动占满全部高度。'),
    keywords: 'sidebar timeline graph 时间线 提交图 显示 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'timeline.defaultScope',
    category: 'log',
    title: tr('时间线默认分支范围'),
    description: tr('侧边栏底部时间线加载时的默认范围：「自动」在落后远程时自动包含上游分支以便直观查看待拉取提交。'),
    keywords: 'timeline scope auto all current 时间线 分支 范围',
    control: {
      kind: 'enum',
      options: [
        { value: 'auto', label: tr('自动') },
        { value: 'current', label: tr('仅当前分支') },
        { value: 'all', label: tr('全部分支') },
      ],
    },
  },
  {
    key: 'graph.colorTheme',
    category: 'log',
    title: tr('分支图颜色主题'),
    description: tr('自定义时间线与三栏 Git 日志中的分支轨道、提交节点与分支徽章配色方案，切换后所有视图立即生效。'),
    keywords:
      'theme color branch dag graph palette tokyo catppuccin nord gruvbox cyberpunk sakura 颜色 主题 分支 配色',
    control: {
      kind: 'branchTheme',
    },
  },

  {
    key: 'commit.template',
    category: 'commit',
    title: tr('提交信息模板'),
    description: tr('在提交框旁点击模板按钮插入内容，可保留已有草稿。'),
    keywords: 'template message 草稿',
    control: { kind: 'text', multiline: true },
  },
  {
    key: 'commit.defaultList',
    category: 'commit',
    title: tr('默认变更列表'),
    description: tr('打开仓库时优先选用已存在的同名列表。留空时记住上次选择，文件归属保持不变。'),
    keywords: 'default list 任务 分组',
    control: { kind: 'text', multiline: false },
  },
  {
    key: 'sidebar.hunkPreviewLines',
    category: 'sidebar',
    title: tr('代码块预览行数'),
    description: tr('展开文件时每个代码块最多显示的增删行数。完整差异仍可单独打开。'),
    keywords: 'hunk preview diff 预览 限制',
    control: { kind: 'number', min: 1, max: 60, unit: tr('行') },
  },
  {
    key: 'sidebar.showShelves',
    category: 'sidebar',
    title: tr('显示搁置架'),
    description: tr('在侧边栏显示搁置架，可单独控制它和 Git 贮藏的可见性。'),
    keywords: 'shelve shelf 搁置架 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'sidebar.showSubmodules',
    category: 'sidebar',
    title: tr('显示子模块'),
    description: tr('检测到 .gitmodules 时显示子模块分组。隐藏后仍可从命令面板管理。'),
    keywords: 'module gitmodules 子模块 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'sidebar.sectionOrder',
    category: 'sidebar',
    title: tr('侧边栏分组顺序'),
    description: tr('使用上下箭头调整分组顺序。文件变更保持在上方，时间线和提交框固定在下方。'),
    keywords: 'order move 排序 位置',
    control: { kind: 'order' },
  },
  {
    key: 'sidebar.collapsedSections',
    category: 'sidebar',
    title: tr('默认折叠的分组'),
    description: tr('选择打开侧边栏时折叠的分组。仍可单击标题临时切换。'),
    keywords: 'collapse expand 展开 收起',
    control: { kind: 'sections' },
  },
  {
    key: 'graph.pinnedBranches',
    category: 'log',
    title: tr('固定分支轨道'),
    description: tr('按优先级填写分支名，最多 6 个。时间线和提交图共用，清空后自动分配轨道。'),
    keywords: 'primary pin graph 主分支 固定轨道',
    control: { kind: 'stringList', placeholder: 'main' },
  },
  {
    key: 'log.foldLinearHistory',
    category: 'log',
    title: tr('默认折叠线性历史'),
    description: tr('打开日志时折叠无分叉的连续提交。可在提交图选项中临时展开。'),
    keywords: 'fold collapse linear 直线 合并',
    control: { kind: 'boolean' },
  },
  {
    key: 'log.excludedBranches',
    category: 'log',
    title: tr('默认排除的分支'),
    description: tr('只在全部分支视图排除独有的提交。填写本地分支名或完整引用，例如 refs/remotes/origin/test。'),
    keywords: 'exclude hide filter 隐藏 过滤',
    control: { kind: 'stringList', placeholder: 'feature/experiment' },
  },
  {
    key: 'log.rowHeight',
    category: 'log',
    title: tr('提交行高'),
    description: tr('调整日志行高，图形轨道和键盘定位同步变化。'),
    keywords: 'row height log 间距',
    control: { kind: 'number', min: 20, max: 40, unit: 'px' },
  },
  {
    key: 'log.columns',
    category: 'log',
    title: tr('日志显示字段'),
    description: tr('选择提交标题旁的字段。标题始终可见。'),
    keywords: 'hash author date badge 短号 作者 日期 徽章',
    control: { kind: 'columns' },
  },
  {
    key: 'diff.contextLines',
    category: 'diff',
    title: tr('上下文行数'),
    description: tr('设置每个差异块前后显示的未更改行数。侧栏代码块分组保持不变。'),
    keywords: 'context 上下文',
    control: { kind: 'number', min: 1, max: 30, unit: tr('行') },
  },
  {
    key: 'diff.wordHighlight',
    category: 'diff',
    title: tr('词级高亮'),
    description: tr('在对应的删除和新增行中突出改变的单词或字符。'),
    keywords: 'words 词级 逐字',
    control: { kind: 'boolean' },
  },
  {
    key: 'diff.wrapLines',
    category: 'diff',
    title: tr('差异代码自动换行'),
    description: tr('在统一和并排视图中折行显示长代码，文件内容保持不变。'),
    keywords: 'wrap 长行 折行',
    control: { kind: 'boolean' },
  },
  {
    key: 'inlineBlame.hoverDelay',
    category: 'blame',
    title: tr('悬停差异延迟'),
    description: tr('在 VS Code 的悬停延迟后，再等待指定时间才加载差异。移开时取消。'),
    keywords: 'hover delay 等待 毫秒',
    control: { kind: 'number', min: 0, max: 2000, unit: 'ms' },
  },
  {
    key: 'editor.heatmapMode',
    category: 'blame',
    title: tr('首选热力图'),
    description: tr('打开热力图选择器时优先显示的着色方式。'),
    keywords: 'heatmap colors 着色 标注',
    control: { kind: 'enum', options: [
      { value: 'age', label: tr('修改时间') },
      { value: 'author', label: tr('作者') },
      { value: 'commit', label: tr('提交') },
    ] },
  },
  {
    key: 'branches.protectedPatterns',
    category: 'branch',
    title: tr('额外保护的分支'),
    description: tr('分支清理额外保留的完整分支名或以 /* 结尾的前缀。内置保护始终生效。'),
    keywords: 'protect cleanup 保护 清理',
    control: { kind: 'stringList', placeholder: 'hotfix/*' },
  },
  {
    key: 'branches.cleanupSelection',
    category: 'branch',
    title: tr('分支清理预选'),
    description: tr('仅影响预览时的勾选。只允许删除已合并、未占用且未受保护的本地分支。'),
    keywords: 'gone merged cleanup 上游 手选',
    control: { kind: 'enum', options: [
      { value: 'merged', label: tr('已合并') },
      { value: 'gone', label: tr('已合并且上游消失') },
      { value: 'manual', label: tr('手动选择') },
    ] },
  },
  {
    key: 'submodules.openInNewWindow',
    category: 'sync',
    title: tr('在新窗口打开子模块'),
    description: tr('关闭后使用当前 VS Code 窗口打开子模块。'),
    keywords: 'submodule window 子模块 窗口',
    control: { kind: 'boolean' },
  },
  {
    key: 'appearance.compact',
    category: 'system',
    title: tr('紧凑模式'),
    description: tr('减小侧边栏和设置面板的行距，适合较小窗口。日志行高可以单独调整。'),
    keywords: 'compact density 紧凑 密度',
    control: { kind: 'boolean' },
  },
  {
    key: 'appearance.animations',
    category: 'system',
    title: tr('界面动画'),
    description: tr('控制 GitSlate 面板中的过渡和动画，同时尊重系统的减少动态效果偏好。'),
    keywords: 'animation motion 闪烁 过渡',
    control: { kind: 'boolean' },
  },
  {
    key: 'performance.largeRepository',
    category: 'system',
    title: tr('大仓库模式'),
    description: tr('减小日志和时间线的分页大小，跳过日志总数统计，降低首次加载成本。'),
    keywords: 'performance large repository 性能 大仓库 分页',
    control: { kind: 'boolean' },
  },

  // 2. Inline Blame
  {
    key: 'inlineBlame.enabled',
    category: 'blame',
    title: tr('启用行内 Git Blame'),
    description: tr('在编辑器当前光标行尾淡灰显示最近修改信息，悬停可快速查看提交差异、打开文件透视或在日志中定位。'),
    keywords: 'blame inline 行内 作者 提交信息 开关',
    control: { kind: 'boolean' },
  },
  {
    key: 'inlineBlame.hoverDiff',
    category: 'blame',
    title: tr('悬停差异预览'),
    description: tr('悬停当前行时按需显示代码差异和词级变化。'),
    keywords: 'blame hover diff 悬停 差异',
    control: { kind: 'boolean' },
  },
  {
    key: 'codeLens.enabled',
    category: 'blame',
    title: tr('函数与类型 CodeLens'),
    description: tr('在函数与类型上方显示最近修改和贡献者，点击查看历史。'),
    keywords: 'codelens type function 函数 归属',
    control: { kind: 'boolean' },
  },
  {
    key: 'inlineBlame.format',
    category: 'blame',
    title: tr('显示内容格式'),
    description: tr('自由选择行尾 Blame 展示的字段组合，兼顾高信息密度与清爽代码视野。'),
    keywords: 'blame format template author hash summary 显示 内容 字段 格式 短哈希 摘要',
    control: {
      kind: 'enum',
      options: [
        { value: 'full', label: tr('作者, 日期 · 摘要') },
        { value: 'hashFull', label: tr('短哈希 · 作者, 日期 · 摘要') },
        { value: 'compact', label: tr('作者, 日期') },
        { value: 'authorOnly', label: tr('仅作者') },
        { value: 'summaryOnly', label: tr('日期 · 摘要') },
      ],
    },
  },
  {
    key: 'inlineBlame.dateFormat',
    category: 'blame',
    title: tr('行内 Blame 日期格式'),
    description: tr('选择行尾 Blame 注释中日期的展示样式，修改后当前编辑器立即生效。'),
    keywords: 'blame date format short relative iso 日期 格式',
    control: {
      kind: 'enum',
      options: [
        { value: 'short', label: tr('短日期 (12月23日)') },
        { value: 'relative', label: tr('相对时间 (2小时前)') },
        { value: 'iso', label: 'ISO (2026-12-23)' },
      ],
    },
  },
  {
    key: 'inlineBlame.maxSummaryLength',
    category: 'blame',
    title: tr('Blame 摘要最大长度'),
    description: tr('限制行尾显示的提交标题字符数，避免超长提交说明挤占代码视野（范围 20–160）。'),
    keywords: 'blame summary length truncate 摘要 长度 截断',
    control: {
      kind: 'number',
      min: 20,
      max: 160,
      step: 8,
      unit: tr('字符'),
      presets: [
        { value: 48, label: '48' },
        { value: 64, label: '64' },
        { value: 96, label: '96' },
        { value: 120, label: '120' },
      ],
    },
  },
  {
    key: 'inlineBlame.showUncommitted',
    category: 'blame',
    title: tr('未提交行显示修改提示'),
    description: tr('开启后在本地已修改但尚未提交的行尾显示「你 · 未提交的更改」；关闭则仅显示已提交历史。'),
    keywords: 'blame uncommitted dirty 未提交 提示',
    control: { kind: 'boolean' },
  },
  {
    key: 'inlineBlame.hideOnEmptyLines',
    category: 'blame',
    title: tr('空白行隐藏行内 Blame'),
    description: tr('光标停在空行或仅含空格/缩进的行时自动隐藏行尾 Blame，保持空行视觉干净。'),
    keywords: 'blame empty blank line hide 空行 空白 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'inlineBlame.fontStyle',
    category: 'blame',
    title: tr('文字样式'),
    description: tr('切换行尾 Blame 注释的字体风格，斜体可进一步区分代码正文与提交注释。'),
    keywords: 'blame font italic normal 字体 斜体 样式',
    control: {
      kind: 'enum',
      options: [
        { value: 'normal', label: tr('常规') },
        { value: 'italic', label: tr('斜体') },
      ],
    },
  },
  {
    key: 'inlineBlame.opacity',
    category: 'blame',
    title: tr('文字不透明度'),
    description: tr('微调行尾 Blame 的视觉淡化程度，避免与正常代码混淆（范围 20%–100%）。'),
    keywords: 'blame opacity alpha dim 透明度 淡化 颜色',
    control: {
      kind: 'number',
      min: 20,
      max: 100,
      step: 5,
      unit: '%',
      presets: [
        { value: 45, label: '45%' },
        { value: 65, label: '65%' },
        { value: 80, label: '80%' },
        { value: 100, label: '100%' },
      ],
    },
  },
  {
    key: 'inlineBlame.marginCh',
    category: 'blame',
    title: tr('距离行尾留白间距'),
    description: tr('设置行尾 Blame 注释与代码末尾之间的水平留白字符数（范围 2–16 ch）。'),
    keywords: 'blame margin spacing gap 间距 留白',
    control: {
      kind: 'number',
      min: 2,
      max: 16,
      step: 1,
      unit: 'ch',
      presets: [
        { value: 2, label: '2 ch' },
        { value: 4, label: '4 ch' },
        { value: 6, label: '6 ch' },
        { value: 8, label: '8 ch' },
      ],
    },
  },

  // 3. Diff Viewer
  {
    key: 'diff.defaultScope',
    category: 'diff',
    title: tr('Diff 默认浏览模式'),
    description: tr('「单文件」点击左侧目录瞬间切换零卡顿；「全部」支持连续滚动浏览全部文件并自动高亮同步目录。'),
    keywords: 'diff scope single all 单文件 全部 合并差异',
    control: {
      kind: 'enum',
      options: [
        { value: 'single', label: tr('单文件即时切换') },
        { value: 'all', label: tr('全部连续滚动') },
      ],
    },
  },
  {
    key: 'diff.defaultLayout',
    category: 'diff',
    title: tr('Diff 默认对比布局'),
    description: tr('打开合并差异或提交差异时的默认排版方式。'),
    keywords: 'diff layout unified split 统一 并排 布局',
    control: {
      kind: 'enum',
      options: [
        { value: 'unified', label: tr('统一视图') },
        { value: 'split', label: tr('并排对比') },
      ],
    },
  },
  {
    key: 'diff.ignoreWhitespace',
    category: 'diff',
    title: tr('忽略空白字符差异 (-w)'),
    description: tr('开启后自动向 git diff / git show 传入 -w，过滤纯缩进、行尾空格导致的噪音变更。'),
    keywords: 'diff whitespace -w 忽略 空白 缩进 空格',
    control: { kind: 'boolean' },
  },
  {
    key: 'diff.maxFileSizeKB',
    category: 'diff',
    title: tr('单文件 Diff 保护阈值'),
    description: tr('超过该体积的单个变更文件将自动降级保护，避免超大生成文件或锁文件拖慢渲染（范围 64–4096 KB）。'),
    keywords: 'diff size limit performance 大小 阈值 性能 大文件',
    control: {
      kind: 'number',
      min: 64,
      max: 4096,
      step: 64,
      unit: 'KB',
      presets: [
        { value: 256, label: '256 KB' },
        { value: 512, label: '512 KB' },
        { value: 1024, label: '1 MB' },
        { value: 2048, label: '2 MB' },
      ],
    },
  },

  // 4. Sync & Worktree
  {
    key: 'sync.pullStrategy',
    category: 'sync',
    title: tr('拉取 (Pull) 合并策略'),
    description: tr('点击侧边栏「拉取」按钮时附加的合并参数；选「跟随仓库配置」则完全尊重 git config 设置。'),
    keywords: 'pull rebase ff-only sync merge 拉取 变基 快进 同步',
    control: {
      kind: 'enum',
      options: [
        { value: 'default', label: tr('跟随仓库配置') },
        { value: 'rebase', label: tr('变基 (--rebase)') },
        { value: 'ff-only', label: tr('仅快进 (--ff-only)') },
      ],
    },
  },
  {
    key: 'sync.autoFetchIntervalMinutes',
    category: 'sync',
    title: tr('后台定时抓取 (Auto Fetch)'),
    description: tr('按固定间隔静默执行 git fetch --all --prune 以刷新远程落后/领先计数（↓N）；设为 0 表示关闭。'),
    keywords: 'fetch auto sync interval 定时 抓取 远程 同步',
    control: {
      kind: 'number',
      min: 0,
      max: 120,
      step: 5,
      unit: tr('分钟'),
      presets: [
        { value: 0, label: tr('已关闭') },
        { value: 5, label: tr('5 分钟') },
        { value: 10, label: tr('10 分钟') },
        { value: 15, label: tr('15 分钟') },
        { value: 30, label: tr('30 分钟') },
      ],
    },
  },
  {
    key: 'worktree.copyIgnoredFiles',
    category: 'sync',
    title: tr('新建工作树自动复制的忽略文件'),
    description: tr('创建新 Worktree 时自动从当前工作树拷贝这些未被 Git 跟踪的本地配置/索引文件（支持文件或目录路径）。'),
    keywords: 'worktree copy ignored clangd env compile_commands 工作树 复制 忽略文件',
    control: {
      kind: 'stringList',
      placeholder: tr('输入相对路径，例如 .env.local 或 .vscode/settings.json'),
    },
  },

  // 5. Status Bar & System
  {
    key: 'statusBar.showWorktree',
    category: 'system',
    title: tr('状态栏显示「工作树」入口'),
    description: tr('在 VS Code 底部状态栏左侧显示当前工作树名称及快速切换入口。'),
    keywords: 'statusbar worktree 状态栏 工作树',
    control: { kind: 'boolean' },
  },
  {
    key: 'statusBar.showDiff',
    category: 'system',
    title: tr('状态栏显示「合并差异」入口'),
    description: tr('在底部状态栏显示未提交改动数量并一键打开合并差异查看器。'),
    keywords: 'statusbar diff 状态栏 合并差异',
    control: { kind: 'boolean' },
  },
  {
    key: 'statusBar.showLog',
    category: 'system',
    title: tr('状态栏显示「Git 日志」入口'),
    description: tr('在底部状态栏显示独立窗口三栏 Git 日志的快捷打开入口。'),
    keywords: 'statusbar log 状态栏 日志',
    control: { kind: 'boolean' },
  },
  {
    key: 'autoRefresh.enabled',
    category: 'system',
    title: tr('工作区实时文件监听与自动刷新'),
    description: tr('自动监听工作区磁盘变动与窗口聚焦并刷新更改列表（已自动过滤 .gitignore 产物）；超大仓库如需省电可关闭改为手动刷新。'),
    keywords: 'watch auto refresh filesystem 实时 监听 自动刷新',
    control: { kind: 'boolean' },
  },
  {
    key: 'git.path',
    category: 'system',
    title: tr('自定义 Git 可执行文件路径'),
    description: tr('留空时自动使用系统 PATH 中的 git；适用于 Windows 便携版 Git 或 macOS 多版本 Homebrew Git。'),
    keywords: 'git path executable binary windows mac 路径 可执行文件',
    control: {
      kind: 'gitPath',
      placeholder: tr('留空使用系统 PATH（例如 /opt/homebrew/bin/git 或 C:\\Program Files\\Git\\bin\\git.exe）'),
    },
  },
];

function NumberControl({
  value,
  min,
  max,
  step = 1,
  unit,
  presets,
  onCommit,
  setting,
}: {
  setting: SettingKey;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  presets?: ReadonlyArray<{ value: number; label: string }>;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const parsed = Number(draft.trim());
    if (!draft.trim() || !Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = sanitizeSettingValue(setting, parsed) as number;
    setDraft(String(clamped));
    if (clamped !== value) {
      onCommit(clamped);
    }
  };

  return (
    <div class="wg-set-number-wrap">
      {presets && presets.length > 0 && (
        <div class="wg-set-presets">
          {presets.map((p) => (
            <button
              key={p.value}
              type="button"
              class={`wg-set-preset-btn${value === p.value ? ' active' : ''}`}
              onClick={() => onCommit(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}
      <div class="wg-set-num-box">
        <input
          type="number"
          class="wg-set-num-input"
          min={min}
          max={max}
          step={step}
          value={draft}
          onInput={(e) => setDraft((e.currentTarget as HTMLInputElement).value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commit();
              (e.currentTarget as HTMLInputElement).blur();
            } else if (e.key === 'Escape') {
              setDraft(String(value));
              (e.currentTarget as HTMLInputElement).blur();
            }
          }}
        />
        <span class="wg-set-num-unit">{unit}</span>
      </div>
    </div>
  );
}

function GitPathControl({
  value,
  placeholder,
  probeResult,
  probing,
  onCommit,
  onProbe,
}: {
  value: string;
  placeholder: string;
  probeResult: { ok: boolean; text: string } | null;
  probing: boolean;
  onCommit: (next: string) => void;
  onProbe: (candidate: string) => void;
}) {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const commit = () => {
    const trimmed = draft.trim();
    setDraft(trimmed);
    if (trimmed !== value) {
      onCommit(trimmed);
    }
  };

  return (
    <div class="wg-set-path-wrap">
      <div class="wg-set-path-row">
        <input
          type="text"
          class="wg-set-text-input"
          value={draft}
          placeholder={placeholder}
          onInput={(e) => setDraft((e.currentTarget as HTMLInputElement).value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commit();
            } else if (e.key === 'Escape') {
              setDraft(value);
            }
          }}
        />
        <button
          type="button"
          class="wg-set-action-btn"
          disabled={probing}
          title={tr('执行 git --version 验证当前路径是否可用')}
          onClick={() => {
            commit();
            onProbe(draft.trim());
          }}
        >
          <i class={`codicon ${probing ? 'codicon-loading codicon-modifier-spin' : 'codicon-beaker'}`} />
          <span>{probing ? tr('检测中…') : tr('检测 Git')}</span>
        </button>
      </div>
      {probeResult && (
        <div class={`wg-set-probe-result ${probeResult.ok ? 'ok' : 'err'}`}>
          <i class={`codicon ${probeResult.ok ? 'codicon-pass' : 'codicon-error'}`} />
          <span>{probeResult.text}</span>
        </div>
      )}
    </div>
  );
}

function TextControl({ value, multiline, onCommit }: {
  value: string; multiline: boolean; onCommit: (next: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const props = {
    class: 'wg-set-text-input', value: draft,
    onInput: (e: Event) => setDraft((e.target as HTMLInputElement).value),
    onBlur: () => {
      const next = multiline ? draft : draft.trim();
      setDraft(next);
      if (next !== value) onCommit(next);
    },
  };
  return multiline
    ? <textarea {...props} rows={4} placeholder={tr('输入多行提交模板…')} />
    : <input {...props} placeholder={tr('已有的列表名称')} onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }} />;
}

const FIELD_NAMES: Record<string, string> = {
  worktrees: tr('工作树'), branches: tr('分支'), stashes: tr('贮藏'), shelves: tr('搁置架'), submodules: tr('子模块'),
  hash: tr('短提交号'), author: tr('作者'), date: tr('时间'), refs: tr('分支标签'),
};

function FieldControl({ kind, items, onChange }: {
  kind: 'order' | 'sections' | 'columns'; items: string[]; onChange: (next: string[]) => void;
}) {
  const move = (i: number, offset: number) => {
    const next = items.slice();
    [next[i], next[i + offset]] = [next[i + offset], next[i]];
    onChange(next);
  };
  if (kind === 'order') return (
    <ol class="wg-set-order">
      {items.map((id, i) => <li key={id}>
        <span>{FIELD_NAMES[id]}</span>
        <button type="button" class="wg-icon-btn" disabled={i === 0} title={tr('上移 {0}', FIELD_NAMES[id])}
          onClick={() => move(i, -1)}><i class="codicon codicon-arrow-up" /></button>
        <button type="button" class="wg-icon-btn" disabled={i === items.length - 1} title={tr('下移 {0}', FIELD_NAMES[id])}
          onClick={() => move(i, 1)}><i class="codicon codicon-arrow-down" /></button>
      </li>)}
    </ol>
  );
  return (
    <div class="wg-set-fields">
      {(kind === 'columns' ? LOG_COLUMNS : SIDEBAR_SECTIONS).map((id) => (
        <label key={id}>
          <input type="checkbox" checked={items.includes(id)}
            onChange={() => onChange(items.includes(id) ? items.filter((v) => v !== id) : [...items, id])} />
          {FIELD_NAMES[id]}
        </label>
      ))}
    </div>
  );
}

function StringListControl({
  setting,
  items,
  placeholder,
  onChange,
}: {
  setting: SettingKey;
  items: string[];
  placeholder: string;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState('');

  const autolinks = setting === 'autolinks';
  const invalid = draft.trim() && listItemProblem(setting, draft.trim());
  const limit = autolinks ? 20 : setting === 'graph.pinnedBranches' ? 6 : Infinity;
  const full = items.length >= limit;
  const addItem = () => {
    if (invalid || full) return;
    const trimmed = draft.trim();
    if (!trimmed) return;
    if (!items.includes(trimmed)) {
      onChange([...items, trimmed]);
    }
    setDraft('');
  };

  const removeItem = (target: string) => {
    onChange(items.filter((item) => item !== target));
  };

  return (
    <div class="wg-set-list-wrap">
      <div class="wg-set-chip-list">
        {items.length === 0 ? (
          <span class="wg-set-list-empty">{autolinks ? tr('当前仅识别内置的工单和合并请求引用') : tr('暂未添加条目')}</span>
        ) : (
          items.map((item) => (
            <span key={item} class="wg-set-chip">
              <span class="wg-set-chip-text">{item}</span>
              <button
                type="button"
                class="wg-set-chip-remove"
                title={tr('移除 {0}', item)}
                onClick={() => removeItem(item)}
              >
                <i class="codicon codicon-close" />
              </button>
            </span>
          ))
        )}
      </div>
      <div class="wg-set-list-add">
        <input
          type="text"
          class="wg-set-text-input"
          value={draft}
          placeholder={placeholder}
          onInput={(e) => setDraft((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addItem();
            }
          }}
        />
        <button
          type="button"
          class="wg-set-action-btn"
          disabled={!draft.trim() || !!invalid || full}
          onClick={addItem}
        >
          <i class="codicon codicon-add" />
          <span>{tr('添加')}</span>
        </button>
      </div>
      {invalid && <span role="alert" class="wg-stat-del">{invalid}</span>}
      {full && <span class="wg-set-list-empty">{tr('最多可添加 {0} 项', limit)}</span>}
    </div>
  );
}

function BranchThemeControl({
  value,
  onChange,
}: {
  value: BranchColorThemeId;
  onChange: (next: BranchColorThemeId) => void;
}) {
  return (
    <div class="wg-set-theme-grid" role="radiogroup" aria-label={tr('分支图颜色主题')}>
      {BRANCH_COLOR_THEMES.map((theme) => {
        const selected = value === theme.id;
        const [c0, c1, c2, c3] = theme.previewColors;
        return (
          <button
            key={theme.id}
            type="button"
            role="radio"
            aria-checked={selected}
            class={`wg-set-theme-card${selected ? ' active' : ''}`}
            onClick={() => onChange(theme.id)}
          >
            <div class="wg-set-theme-top">
              <div class="wg-set-theme-preview" aria-hidden="true">
                <svg width="46" height="36" viewBox="0 0 46 36" fill="none">
                  {/* Main lane */}
                  <path d="M10 4V32" stroke={c0} stroke-width="2" stroke-linecap="round" />
                  {/* Feature branch curving out & merging */}
                  <path
                    d="M10 26C10 20 22 20 22 14V8"
                    stroke={c1}
                    stroke-width="1.8"
                    stroke-linecap="round"
                  />
                  {/* Second side lane */}
                  <path
                    d="M22 20C22 16 34 16 34 11V6"
                    stroke={c2}
                    stroke-width="1.6"
                    stroke-linecap="round"
                    opacity="0.92"
                  />
                  {/* Tag/accent branch */}
                  <path
                    d="M10 15C14 15 16 11 22 11"
                    stroke={c3}
                    stroke-width="1.5"
                    stroke-linecap="round"
                    opacity="0.85"
                  />
                  {/* Nodes */}
                  <circle cx="10" cy="8" r="3.4" fill="var(--wg-bg-editor)" stroke={c0} stroke-width="1.8" />
                  <circle cx="10" cy="18" r="2.6" fill={c0} />
                  <circle cx="10" cy="28" r="2.6" fill={c0} />
                  <circle cx="22" cy="10" r="2.6" fill={c1} />
                  <circle cx="34" cy="8" r="2.4" fill={c2} />
                </svg>
              </div>
              <div class="wg-set-theme-meta">
                <div class="wg-set-theme-name-row">
                  <span class="wg-set-theme-name">{theme.name}</span>
                  {theme.name !== theme.enName && <span class="wg-set-theme-en">{theme.enName}</span>}
                  {selected && <i class="codicon codicon-check wg-set-theme-check" />}
                </div>
                <div class="wg-set-theme-desc">{theme.description}</div>
              </div>
            </div>
            <div class="wg-set-theme-swatches" aria-hidden="true">
              {theme.previewColors.map((hex, idx) => (
                <span
                  key={idx}
                  class="wg-set-swatch"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </button>
        );
      })}
    </div>
  );
}

export function SettingsApp() {
  const [snapshot, setSnapshot] = useState<SettingsPanelSnapshot | null>(null);
  const contentRef = useRef<HTMLElement>(null);
  const [activeCategory, setActiveCategory] = useState<CategoryId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [modifiedOnly, setModifiedOnly] = useState(false);
  const [probeResult, setProbeResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [probingGit, setProbingGit] = useState(false);
  const [toast, setToast] = useState<{ level: 'info' | 'error'; text: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useLayoutEffect(() => {
    const onMsg = (ev: MessageEvent<ExtToSettingsWebviewMessage>) => {
      const msg = ev.data;
      if (msg.type === 'state') {
        setSnapshot(msg.state);
        vscode.setState?.({ scope: msg.state.scope });
      } else if (msg.type === 'gitProbeResult') {
        setProbingGit(false);
        setProbeResult({ ok: msg.ok, text: msg.text });
      } else if (msg.type === 'toast') {
        setToast({ level: msg.level, text: msg.text });
        if (toastTimerRef.current) {
          window.clearTimeout(toastTimerRef.current);
        }
        toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
      }
    };
    window.addEventListener('message', onMsg);
    vscode.postMessage({ type: 'ready' });
    return () => {
      window.removeEventListener('message', onMsg);
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const scope: SettingsScope = snapshot?.scope ?? 'global';

  const isOverriddenInScope = (key: SettingKey, targetScope: SettingsScope): boolean => {
    if (!snapshot) return false;
    const entry = snapshot.values[key];
    return targetScope === 'workspace'
      ? entry.workspaceValue !== undefined
      : entry.globalValue !== undefined;
  };

  const getDisplayValue = <K extends SettingKey>(key: K): GitSlateSettings[K] => {
    if (!snapshot) return DEFAULT_SETTINGS[key];
    const entry = snapshot.values[key];
    if (scope === 'global') {
      return entry.globalValue !== undefined ? entry.globalValue : DEFAULT_SETTINGS[key];
    }
    return entry.workspaceValue !== undefined ? entry.workspaceValue : entry.effective;
  };

  const modifiedByCategory = useMemo(() => {
    const counts: Record<CategoryId, number> = {
      all: 0,
      common: 0,
      commit: 0,
      branch: 0,
      log: 0,
      sidebar: 0,
      blame: 0,
      diff: 0,
      sync: 0,
      system: 0,
    };
    if (!snapshot) return counts;
    for (const def of SETTING_DEFINITIONS) {
      if (isOverriddenInScope(def.key, scope)) {
        counts.all += 1;
        if (COMMON_SETTINGS.has(def.key)) counts.common += 1;
        counts[def.category] += 1;
      }
    }
    return counts;
  }, [snapshot, scope]);

  const queryLower = searchQuery.trim().toLowerCase();
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [activeCategory, queryLower, modifiedOnly]);

  const filteredDefs = useMemo(() => {
    return SETTING_DEFINITIONS.filter((def) => {
      if (modifiedOnly && !isOverriddenInScope(def.key, scope)) return false;
      if (!queryLower && activeCategory !== 'all') {
        return activeCategory === 'common' ? COMMON_SETTINGS.has(def.key) : def.category === activeCategory;
      }
      if (!queryLower) return true;
      return (
        def.title.toLowerCase().includes(queryLower) ||
        def.description.toLowerCase().includes(queryLower) ||
        def.key.toLowerCase().includes(queryLower) ||
        `gitslate.${def.key}`.toLowerCase().includes(queryLower) ||
        def.keywords.toLowerCase().includes(queryLower)
      );
    });
  }, [activeCategory, queryLower, modifiedOnly, snapshot, scope]);

  const visibleSections = useMemo(() => {
    return CATEGORIES.map((cat) => ({
      meta: cat,
      items: filteredDefs.filter((d) => d.category === cat.id),
    })).filter((sec) => sec.items.length > 0);
  }, [filteredDefs]);

  const updateSetting = <K extends SettingKey>(key: K, value: GitSlateSettings[K]) => {
    vscode.postMessage({ type: 'updateSetting', key, value, scope });
  };

  const resetSetting = (key: SettingKey) => {
    vscode.postMessage({ type: 'resetSetting', key, scope });
  };

  const switchScope = (next: SettingsScope) => {
    if (next === 'workspace' && !snapshot?.hasWorkspace) return;
    vscode.postMessage({ type: 'setScope', scope: next });
  };

  if (!snapshot) {
    return <div class="wg-set-loading">{tr('正在加载 GitSlate 设置…')}</div>;
  }

  return (
    <div class="wg-set-root">
      <header class="wg-set-header">
        <div class="wg-set-header-main">
          <div class="wg-set-brand">
            <div class="wg-set-brand-icon">
              <i class="codicon codicon-settings-gear" />
            </div>
            <div class="wg-set-brand-text">
              <div class="wg-set-title">{tr('GitSlate 设置')}</div>
              <div class="wg-set-subtitle">
                {scope === 'workspace'
                  ? tr('当前工作区（{0}）· 写入 .vscode/settings.json', snapshot.workspaceName ?? 'Workspace')
                  : tr('全局设置（用户）· 与 VS Code settings.json 双向实时同步')}
              </div>
            </div>
          </div>

          <div class="wg-set-header-controls">
            <div class="wg-set-scope-seg" role="tablist" aria-label={tr('设置作用域')}>
              <button
                type="button"
                role="tab"
                aria-selected={scope === 'global'}
                class={`wg-set-scope-btn${scope === 'global' ? ' active' : ''}`}
                onClick={() => switchScope('global')}
              >
                <i class="codicon codicon-account" />
                <span>{tr('用户')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope === 'workspace'}
                disabled={!snapshot.hasWorkspace}
                title={
                  snapshot.hasWorkspace
                    ? tr('仅作用于当前工作区：{0}', snapshot.workspaceName ?? '')
                    : tr('请先打开工作区文件夹以配置工作区级设置')
                }
                class={`wg-set-scope-btn${scope === 'workspace' ? ' active' : ''}`}
                onClick={() => switchScope('workspace')}
              >
                <i class="codicon codicon-folder" />
                <span>{tr('当前工作区')}</span>
              </button>
            </div>

            <button type="button" class="wg-set-header-btn" title={tr('打开设置指南')} aria-label={tr('打开设置指南')}
              onClick={() => vscode.postMessage({ type: 'openGuide' })}>
              <i class="codicon codicon-book" />
            </button>
            <button type="button" class="wg-set-header-btn" title={tr('从 JSON 导入当前范围的设置')} aria-label={tr('导入设置')}
              onClick={() => vscode.postMessage({ type: 'importSettings', scope })}>
              <i class="codicon codicon-cloud-download" /><span>{tr('导入')}</span>
            </button>
            <button type="button" class="wg-set-header-btn" title={tr('导出当前范围已修改的设置，跳过 Git 路径')} aria-label={tr('导出设置')}
              disabled={!SETTING_DEFINITIONS.some((d) => d.key !== 'git.path' && isOverriddenInScope(d.key, scope))}
              onClick={() => vscode.postMessage({ type: 'exportSettings', scope })}>
              <i class="codicon codicon-cloud-upload" /><span>{tr('导出')}</span>
            </button>
            <button
              type="button"
              class="wg-set-header-btn"
              aria-label={tr('打开设置 JSON')}
              title={tr('在编辑器中打开{0} settings.json', scope === 'workspace' ? tr('当前工作区') : tr('用户'))}
              onClick={() => vscode.postMessage({ type: 'openNativeJson', scope })}
            >
              <i class="codicon codicon-json" />
              <span>{tr('打开 JSON')}</span>
            </button>

            <button
              type="button"
              class="wg-set-header-btn danger"
              aria-label={tr('恢复默认设置')}
              disabled={modifiedByCategory.all === 0}
              title={tr('清除{0}所有自定义设置并恢复默认', scope === 'workspace' ? tr('当前工作区') : tr('全局'))}
              onClick={() => vscode.postMessage({ type: 'resetAll', scope })}
            >
              <i class="codicon codicon-discard" />
              <span>{tr('恢复默认')}</span>
            </button>
          </div>
        </div>

        <div class="wg-set-search-bar">
          <i class="codicon codicon-search" />
          <input
            ref={searchInputRef}
            type="text"
            class="wg-set-search-input"
            placeholder={tr('搜索设置、功能或配置键…')}
            value={searchQuery}
            onInput={(e) => setSearchQuery((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && searchQuery) {
                setSearchQuery('');
              }
            }}
          />
          {searchQuery && (
            <button
              type="button"
              class="wg-input-clear"
              title={tr('清除搜索')}
              onClick={() => {
                setSearchQuery('');
                searchInputRef.current?.focus();
              }}
            >
              <i class="codicon codicon-close" />
            </button>
          )}
          <button type="button" class="wg-set-filter" aria-pressed={modifiedOnly}
            title={tr('仅显示当前范围的自定义设置')} onClick={() => setModifiedOnly(!modifiedOnly)}>
            <i class="codicon codicon-filter" />{tr(' 已修改 {0}', modifiedByCategory.all)}
          </button>
          <span class="wg-set-search-count">
            {filteredDefs.length} / {SETTING_DEFINITIONS.length}
          </span>
        </div>
      </header>

      <div class="wg-set-body">
        <aside class="wg-set-nav" aria-label={tr('设置分类')}>
          <button
            type="button"
            class={`wg-set-nav-item${activeCategory === 'all' && !queryLower ? ' active' : ''}`}
            onClick={() => {
              setActiveCategory('all');
              setSearchQuery('');
            }}
          >
            <i class="codicon codicon-list-flat" />
            <span class="wg-set-nav-label">{tr('全部设置')}</span>
            {modifiedByCategory.all > 0 && (
              <span class="wg-set-nav-badge" title={tr('{0} 项已修改', modifiedByCategory.all)}>
                {modifiedByCategory.all}
              </span>
            )}
          </button>

          <button type="button"
            class={`wg-set-nav-item${activeCategory === 'common' && !queryLower ? ' active' : ''}`}
            onClick={() => { setActiveCategory('common'); setSearchQuery(''); }}>
            <i class="codicon codicon-star-empty" />
            <span class="wg-set-nav-label">{tr('常用设置')}</span>
            {modifiedByCategory.common > 0 && <span class="wg-set-nav-badge">{modifiedByCategory.common}</span>}
          </button>
          <div class="wg-set-nav-sep" />

          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              class={`wg-set-nav-item${activeCategory === cat.id && !queryLower ? ' active' : ''}`}
              onClick={() => {
                setActiveCategory(cat.id);
                setSearchQuery('');
              }}
            >
              <i class={`codicon ${cat.icon}`} />
              <span class="wg-set-nav-label">{cat.title}</span>
              {modifiedByCategory[cat.id] > 0 && (
                <span class="wg-set-nav-badge" title={tr('{0} 项已修改', modifiedByCategory[cat.id])}>
                  {modifiedByCategory[cat.id]}
                </span>
              )}
            </button>
          ))}
        </aside>

        <main ref={contentRef} class="wg-set-content">
          <div class="wg-set-inner">
            {visibleSections.length === 0 ? (
              <div class="wg-set-empty">
                <i class="codicon codicon-search" />
                <div>{searchQuery ? tr('未找到匹配「{0}」的设置项', searchQuery) : tr('当前分类没有已修改的设置')}</div>
                <button
                  type="button"
                  class="wg-set-action-btn"
                  onClick={() => { setSearchQuery(''); setModifiedOnly(false); }}
                >
                  {tr('清除搜索条件')}
                </button>
              </div>
            ) : (
              visibleSections.map(({ meta, items }) => (
                <section key={meta.id} class="wg-set-section">
                  <div class="wg-set-sec-head">
                    <div class="wg-set-sec-title">
                      <i class={`codicon ${meta.icon}`} />
                      <span>{meta.title}</span>
                    </div>
                    <div class="wg-set-sec-desc">{meta.subtitle}</div>
                  </div>

                  <div class="wg-set-card">
                    {meta.id === 'log' && (
                      <div class="wg-blame-preview-box">
                        <span class="wg-blame-preview-label">{tr('日志行预览')}</span>
                        <div class="wg-set-log-sample" style={{
                          height: getDisplayValue('log.rowHeight'),
                          '--lane': getBranchColorTheme(getDisplayValue('graph.colorTheme')).previewColors[0],
                        }}>
                          <span class="wg-set-log-dot" />
                          <span class="wg-set-log-title">{tr('fix: 保留上次选择')}</span>
                          {getDisplayValue('log.columns').includes('refs') &&
                            <span class="wg-set-log-ref">{getDisplayValue('graph.pinnedBranches')[0] ?? 'feature'}</span>}
                          {getDisplayValue('log.columns').includes('hash') && <code>81a2b36</code>}
                          {getDisplayValue('log.columns').includes('author') && <span>Alex</span>}
                          {getDisplayValue('log.columns').includes('date') && <span>{tr('2 小时前')}</span>}
                        </div>
                      </div>
                    )}
                    {meta.id === 'diff' && (
                      <div class="wg-blame-preview-box">
                        <span class="wg-blame-preview-label">{tr('差异预览')}</span>
                        <div class={`wg-set-diff-sample ${getDisplayValue('diff.defaultLayout')}`}>
                          {['del', 'add'].map((side, i) => (
                            <code key={side} class={side} style={{ whiteSpace: getDisplayValue('diff.wrapLines') ? 'pre-wrap' : 'pre' }}>
                              {i ? '+ ' : '- '}const history = await loadHistory(branch, {'{ limit: '}
                              <span class={getDisplayValue('diff.wordHighlight') ? 'highlight' : ''}>{i ? 100 : 200}</span>
                              {' });'}
                            </code>
                          ))}
                        </div>
                      </div>
                    )}
                    {meta.id === 'blame' && (() => {
                      const enabled = Boolean(getDisplayValue('inlineBlame.enabled'));
                      const format = getDisplayValue('inlineBlame.format') as BlameDisplayFormat;
                      const dateFormat = getDisplayValue('inlineBlame.dateFormat') as BlameDateFormat;
                      const maxSummaryLength = getDisplayValue('inlineBlame.maxSummaryLength') as number;
                      const showUncommitted = Boolean(getDisplayValue('inlineBlame.showUncommitted'));
                      const fontStyle = getDisplayValue('inlineBlame.fontStyle') as BlameFontStyle;
                      const opacity = getDisplayValue('inlineBlame.opacity') as number;
                      const marginCh = getDisplayValue('inlineBlame.marginCh') as number;
                      const previewText = formatInlineBlameText(
                        {
                          shortHash: 'b50089b',
                          author: 'Xiao Yuda',
                          summary: tr('feat(config): 将应用配置迁移到 YAML 并接入 qyg 同步工具'),
                          formattedDate: sampleFormattedDate(dateFormat),
                          isUncommitted: false,
                        },
                        { format, maxSummaryLength, showUncommitted },
                      );
                      return (
                        <div class="wg-blame-preview-box">
                          <div class="wg-blame-preview-head">
                            <span class="wg-blame-preview-label">{tr('实时效果预览')}</span>
                            <span class="wg-blame-preview-meta">
                              {enabled ? `${fontStyle === 'italic' ? tr('斜体') : tr('常规')} · ${opacity}% · ${marginCh}ch` : tr('已关闭')}
                            </span>
                          </div>
                          <div class="wg-blame-preview-editor">
                            <span class="wg-blame-preview-ln">56</span>
                            <span class="wg-blame-preview-code">
                              .integral_limit = WheelTorqueRaw(0.5),
                            </span>
                            {enabled && previewText && (
                              <span
                                class="wg-blame-preview-annot"
                                style={{
                                  marginLeft: `${marginCh}ch`,
                                  fontStyle,
                                  opacity: opacity / 100,
                                }}
                              >
                                {previewText}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                    {items.map((def) => {
                      const modifiedHere = isOverriddenInScope(def.key, scope);
                      const overriddenInOtherScope =
                        scope === 'global'
                          ? isOverriddenInScope(def.key, 'workspace')
                          : isOverriddenInScope(def.key, 'global');
                      const val = getDisplayValue(def.key);
                      const isWideControl =
                        ['text', 'order', 'columns', 'sections'].includes(def.control.kind) ||
                        def.control.kind === 'gitPath' ||
                        def.control.kind === 'stringList' ||
                        def.control.kind === 'branchTheme' ||
                        (def.control.kind === 'enum' && def.control.options.length > 3) ||
                        (def.control.kind === 'number' && Boolean(def.control.presets));

                      return (
                        <div
                          key={def.key}
                          class={`wg-set-row${modifiedHere ? ' modified' : ''}${isWideControl ? ' stacked' : ''}`}
                        >
                          <div class="wg-set-row-info">
                            <div class="wg-set-row-head">
                              <span class="wg-set-row-title">{def.title}</span>
                              <code class="wg-set-key-pill">gitslate.{def.key}</code>
                              {modifiedHere && (
                                <button
                                  type="button"
                                  class="wg-set-reset-btn"
                                  title={tr('恢复该项默认值')}
                                  onClick={() => resetSetting(def.key)}
                                >
                                  <i class="codicon codicon-discard" />
                                  <span>{tr('重置')}</span>
                                </button>
                              )}
                              {overriddenInOtherScope && (
                                <button
                                  type="button"
                                  class="wg-set-other-scope-pill"
                                  title={
                                    scope === 'global'
                                      ? tr('该项在当前工作区有覆盖值，点击切换到工作区查看')
                                      : tr('该项在全局设置中已有自定义值')
                                  }
                                  onClick={() =>
                                    switchScope(scope === 'global' ? 'workspace' : 'global')
                                  }
                                >
                                  {scope === 'global' ? tr('工作区已覆盖') : modifiedHere ? tr('查看全局值') : tr('继承全局自定义')}
                                </button>
                              )}
                            </div>
                            <div class="wg-set-row-desc">{def.description}</div>
                          </div>

                          <div key={scope} class="wg-set-row-ctrl">
                            {def.control.kind === 'text' && (
                              <TextControl value={val as string} multiline={def.control.multiline}
                                onCommit={(next) => updateSetting(def.key, next)} />
                            )}
                            {(def.control.kind === 'columns' || def.control.kind === 'sections' || def.control.kind === 'order') && (
                              <FieldControl kind={def.control.kind} items={val as string[]}
                                onChange={(next) => updateSetting(def.key, next)} />
                            )}
                            {def.control.kind === 'boolean' && (
                              <button
                                type="button"
                                role="switch"
                                aria-label={def.title}
                                aria-checked={Boolean(val)}
                                class={`wg-set-switch${val ? ' on' : ''}`}
                                onClick={() =>
                                  updateSetting(
                                    def.key,
                                    (!val) as GitSlateSettings[typeof def.key],
                                  )
                                }
                              >
                                <span class="wg-set-switch-thumb" />
                              </button>
                            )}

                            {def.control.kind === 'enum' && (
                              <div class="wg-set-seg" role="radiogroup" aria-label={def.title}>
                                {def.control.options.map((opt) => (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={val === opt.value}
                                    class={`wg-set-seg-btn${val === opt.value ? ' active' : ''}`}
                                    onClick={() =>
                                      updateSetting(
                                        def.key,
                                        opt.value as GitSlateSettings[typeof def.key],
                                      )
                                    }
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            )}

                            {def.control.kind === 'number' && (
                              <NumberControl
                                setting={def.key}
                                value={val as number}
                                min={def.control.min}
                                max={def.control.max}
                                step={def.control.step}
                                unit={def.control.unit}
                                presets={def.control.presets}
                                onCommit={(next) =>
                                  updateSetting(
                                    def.key,
                                    next as GitSlateSettings[typeof def.key],
                                  )
                                }
                              />
                            )}

                            {def.control.kind === 'gitPath' && (
                              <GitPathControl
                                value={val as string}
                                placeholder={def.control.placeholder}
                                probeResult={probeResult}
                                probing={probingGit}
                                onCommit={(next) => {
                                  setProbeResult(null);
                                  updateSetting(
                                    def.key,
                                    next as GitSlateSettings[typeof def.key],
                                  );
                                }}
                                onProbe={(candidate) => {
                                  setProbingGit(true);
                                  vscode.postMessage({ type: 'testGitPath', path: candidate });
                                }}
                              />
                            )}

                            {def.control.kind === 'stringList' && (
                              <StringListControl
                                setting={def.key}
                                items={val as string[]}
                                placeholder={def.control.placeholder}
                                onChange={(next) =>
                                  updateSetting(
                                    def.key,
                                    next as GitSlateSettings[typeof def.key],
                                  )
                                }
                              />
                            )}

                            {def.control.kind === 'branchTheme' && (
                              <BranchThemeControl
                                value={val as BranchColorThemeId}
                                onChange={(next) =>
                                  updateSetting(
                                    def.key,
                                    next as GitSlateSettings[typeof def.key],
                                  )
                                }
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))
            )}
          </div>
        </main>
      </div>

      {toast && (
        <div class={`wg-toast ${toast.level}`} role="status">
          <i class={`codicon ${toast.level === 'error' ? 'codicon-error' : 'codicon-check'}`} />
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
