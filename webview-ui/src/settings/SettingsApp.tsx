import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  ExtToSettingsWebviewMessage,
  SettingsWebviewMessage,
} from '../../../src/shared/protocol';
import {
  BRANCH_COLOR_THEMES,
  type BranchColorThemeId,
} from '../../../src/shared/branchThemes';
import { formatInlineBlameText, sampleFormattedDate } from '../../../src/shared/blameFormat';
import {
  DEFAULT_SETTINGS,
  type BlameDateFormat,
  type BlameDisplayFormat,
  type BlameFontStyle,
  type GitSlateSettings,
  type SettingKey,
  type SettingsPanelSnapshot,
  type SettingsScope,
} from '../../../src/shared/settings';
import { parseAutoLink } from '../../../src/shared/references';
import { getVsCodeApi } from '../common/vscodeApi';

const vscode = getVsCodeApi<SettingsWebviewMessage>();

type CategoryId = 'all' | 'sidebar' | 'blame' | 'diff' | 'sync' | 'system';

interface CategoryMeta {
  id: Exclude<CategoryId, 'all'>;
  title: string;
  subtitle: string;
  icon: string;
}

const CATEGORIES: readonly CategoryMeta[] = [
  {
    id: 'sidebar',
    title: '提交与侧边栏',
    subtitle: '提交工作流、文件树展示、活动栏角标、时间线范围与分支图配色主题',
    icon: 'codicon-source-control',
  },
  {
    id: 'blame',
    title: '行内 Blame',
    subtitle: '光标行尾提交注释的显示字段、日期格式、空白行隐藏与字体透明度样式',
    icon: 'codicon-comment',
  },
  {
    id: 'diff',
    title: '差异查看器',
    subtitle: '合并差异浏览模式、布局、忽略空白字符与大文件保护阈值',
    icon: 'codicon-diff-multiple',
  },
  {
    id: 'sync',
    title: '同步与工作树',
    subtitle: '拉取合并策略、后台定时抓取与新建 Worktree 自动复制忽略文件',
    icon: 'codicon-sync',
  },
  {
    id: 'system',
    title: '状态栏与系统',
    subtitle: '底部状态栏入口显示、实时文件监听与自定义 Git 可执行文件',
    icon: 'codicon-tools',
  },
];

type SettingControlMeta =
  | { kind: 'boolean' }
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
  category: Exclude<CategoryId, 'all'>;
  title: string;
  description: string;
  keywords: string;
  control: SettingControlMeta;
}

const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  // 1. Commit & Sidebar
  {
    key: 'commitMode',
    category: 'sidebar',
    title: '默认提交模式',
    description: '勾选模式通过临时索引只提交选中文件，不污染原有暂存区；也可切换为传统 Staged / Unstaged 暂存区工作流。',
    keywords: 'commit changelist staged 勾选 暂存区 提交',
    control: {
      kind: 'enum',
      options: [
        { value: 'changelist', label: '勾选模式 (Changelist)' },
        { value: 'staged', label: '传统暂存区' },
      ],
    },
  },
  {
    key: 'commit.wrapColumn',
    category: 'sidebar',
    title: '提交正文自动换行',
    description: '提交时按指定列宽换行，标题、代码块和尾注保持原样。中文字符占两列。0 关闭，启用时最少 20 列。',
    keywords: 'wrap commit message 提交 换行 正文',
    control: {
      kind: 'number', min: 0, max: 120, unit: '列',
      presets: [{ value: 0, label: '关闭' }, { value: 72, label: '72 列' }, { value: 80, label: '80 列' }],
    },
  },
  {
    key: 'autolinks',
    category: 'sidebar',
    title: '自定义工单链接',
    description: '每项填写「正则 => HTTPS 地址」。$0 是完整匹配，$1 是第一捕获组。支持短标识符，最多 20 条规则。',
    keywords: 'autolink jira issue regex 工单 正则 链接',
    control: { kind: 'stringList', placeholder: 'TASK-(\\d+) => https://example.org/tickets/$1' },
  },
  {
    key: 'sidebar.defaultViewMode',
    category: 'sidebar',
    title: '变更列表默认视图',
    description: '控制侧边栏「更改」与「未跟踪文件」列表的展示形态，随时也可在顶栏一键切换。',
    keywords: 'view flat tree 平铺 目录树 更改列表',
    control: {
      kind: 'enum',
      options: [
        { value: 'flat', label: '平铺列表' },
        { value: 'tree', label: '折叠目录树' },
      ],
    },
  },
  {
    key: 'sidebar.activityBadge',
    category: 'sidebar',
    title: '活动栏未提交数量角标',
    description: '在左侧活动栏 GitSlate 图标上实时显示未提交文件数；多仓库工作区可选择统计全部仓库或仅统计当前选中仓库。',
    keywords: 'badge activity bar icon 角标 数量 活动栏',
    control: {
      kind: 'enum',
      options: [
        { value: 'all', label: '全部仓库' },
        { value: 'active', label: '仅当前仓库' },
        { value: 'off', label: '关闭' },
      ],
    },
  },
  {
    key: 'sidebar.showInspectTab',
    category: 'sidebar',
    title: '显示「变更 / 透视」顶部切换栏',
    description: '控制侧边栏顶部的「变更」与「透视」标签切换栏（支持按 Tab 键切换）；关闭后仅保留提交与变更视图。',
    keywords: 'sidebar inspect tab lens 透视 切换 标签页',
    control: { kind: 'boolean' },
  },
  {
    key: 'sidebar.showWorktrees',
    category: 'sidebar',
    title: '侧边栏显示「工作树」分组',
    description: '在侧边栏更改列表下方展示当前仓库的工作树列表与快捷操作；不使用 Worktree 时可关闭释放空间。',
    keywords: 'sidebar worktree 工作树 显示 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'sidebar.showStashes',
    category: 'sidebar',
    title: '侧边栏显示「贮藏」分组',
    description: '在侧边栏展示 Stash 贮藏清单与新建/应用/弹出操作；关闭后仍可通过命令面板或 Git 日志管理贮藏。',
    keywords: 'sidebar stash 贮藏 显示 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'sidebar.showBranches',
    category: 'sidebar',
    title: '侧边栏显示「分支」分组',
    description: '在侧边栏展示本地与远程分支树；关闭后仍可点击顶部当前分支名快速切换分支。',
    keywords: 'sidebar branch 分支 显示 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'sidebar.showTimeline',
    category: 'sidebar',
    title: '侧边栏显示「时间线」提交图',
    description: '在提交区上方显示紧凑的分支提交时间线；关闭后上方变更列表将自动占满全部高度。',
    keywords: 'sidebar timeline graph 时间线 提交图 显示 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'timeline.defaultScope',
    category: 'sidebar',
    title: '时间线默认分支范围',
    description: '侧边栏底部时间线加载时的默认范围：「自动」在落后远程时自动包含上游分支以便直观查看待拉取提交。',
    keywords: 'timeline scope auto all current 时间线 分支 范围',
    control: {
      kind: 'enum',
      options: [
        { value: 'auto', label: '自动' },
        { value: 'current', label: '仅当前分支' },
        { value: 'all', label: '全部分支' },
      ],
    },
  },
  {
    key: 'graph.colorTheme',
    category: 'sidebar',
    title: '分支图颜色主题',
    description: '自定义时间线与三栏 Git 日志中的分支轨道、提交节点与分支徽章配色方案，切换后所有视图立即生效。',
    keywords:
      'theme color branch dag graph palette tokyo catppuccin nord gruvbox cyberpunk sakura 颜色 主题 分支 配色',
    control: {
      kind: 'branchTheme',
    },
  },

  // 2. Inline Blame
  {
    key: 'inlineBlame.enabled',
    category: 'blame',
    title: '启用行内 Git Blame',
    description: '在编辑器当前光标行尾淡灰显示最近修改信息，悬停可快速查看提交差异、打开文件透视或在日志中定位。',
    keywords: 'blame inline 行内 作者 提交信息 开关',
    control: { kind: 'boolean' },
  },
  {
    key: 'inlineBlame.hoverDiff',
    category: 'blame',
    title: '悬停差异预览',
    description: '悬停当前行时按需显示代码差异和词级变化。',
    keywords: 'blame hover diff codelens 函数 归属',
    control: { kind: 'boolean' },
  },
  {
    key: 'codeLens.enabled',
    category: 'blame',
    title: '函数与类型 CodeLens',
    description: '在函数与类型上方显示最近修改和贡献者，点击查看历史。',
    keywords: 'blame hover diff codelens 函数 归属',
    control: { kind: 'boolean' },
  },
  {
    key: 'inlineBlame.format',
    category: 'blame',
    title: '显示内容格式',
    description: '自由选择行尾 Blame 展示的字段组合，兼顾高信息密度与清爽代码视野。',
    keywords: 'blame format template author hash summary 显示 内容 字段 格式 短哈希 摘要',
    control: {
      kind: 'enum',
      options: [
        { value: 'full', label: '作者, 日期 · 摘要' },
        { value: 'hashFull', label: '短哈希 · 作者, 日期 · 摘要' },
        { value: 'compact', label: '作者, 日期' },
        { value: 'authorOnly', label: '仅作者' },
        { value: 'summaryOnly', label: '日期 · 摘要' },
      ],
    },
  },
  {
    key: 'inlineBlame.dateFormat',
    category: 'blame',
    title: '行内 Blame 日期格式',
    description: '选择行尾 Blame 注释中日期的展示样式，修改后当前编辑器立即生效。',
    keywords: 'blame date format short relative iso 日期 格式',
    control: {
      kind: 'enum',
      options: [
        { value: 'short', label: '短日期 (12月23日)' },
        { value: 'relative', label: '相对时间 (2小时前)' },
        { value: 'iso', label: 'ISO (2026-12-23)' },
      ],
    },
  },
  {
    key: 'inlineBlame.maxSummaryLength',
    category: 'blame',
    title: 'Blame 摘要最大长度',
    description: '限制行尾显示的提交标题字符数，避免超长提交说明挤占代码视野（范围 20–160）。',
    keywords: 'blame summary length truncate 摘要 长度 截断',
    control: {
      kind: 'number',
      min: 20,
      max: 160,
      step: 8,
      unit: '字符',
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
    title: '未提交行显示修改提示',
    description: '开启后在本地已修改但尚未提交的行尾显示「你 · 未提交的更改」；关闭则仅显示已提交历史。',
    keywords: 'blame uncommitted dirty 未提交 提示',
    control: { kind: 'boolean' },
  },
  {
    key: 'inlineBlame.hideOnEmptyLines',
    category: 'blame',
    title: '空白行隐藏行内 Blame',
    description: '光标停在空行或仅含空格/缩进的行时自动隐藏行尾 Blame，保持空行视觉干净。',
    keywords: 'blame empty blank line hide 空行 空白 隐藏',
    control: { kind: 'boolean' },
  },
  {
    key: 'inlineBlame.fontStyle',
    category: 'blame',
    title: '文字样式',
    description: '切换行尾 Blame 注释的字体风格，斜体可进一步区分代码正文与提交注释。',
    keywords: 'blame font italic normal 字体 斜体 样式',
    control: {
      kind: 'enum',
      options: [
        { value: 'normal', label: '常规' },
        { value: 'italic', label: '斜体' },
      ],
    },
  },
  {
    key: 'inlineBlame.opacity',
    category: 'blame',
    title: '文字不透明度',
    description: '微调行尾 Blame 的视觉淡化程度，避免与正常代码混淆（范围 20%–100%）。',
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
    title: '距离行尾留白间距',
    description: '设置行尾 Blame 注释与代码末尾之间的水平留白字符数（范围 2–16 ch）。',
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
    title: 'Diff 默认浏览模式',
    description: '「单文件」点击左侧目录瞬间切换零卡顿；「全部」支持连续滚动浏览全部文件并自动高亮同步目录。',
    keywords: 'diff scope single all 单文件 全部 合并差异',
    control: {
      kind: 'enum',
      options: [
        { value: 'single', label: '单文件即时切换' },
        { value: 'all', label: '全部连续滚动' },
      ],
    },
  },
  {
    key: 'diff.defaultLayout',
    category: 'diff',
    title: 'Diff 默认对比布局',
    description: '打开合并差异或提交差异时的默认排版方式。',
    keywords: 'diff layout unified split 统一 并排 布局',
    control: {
      kind: 'enum',
      options: [
        { value: 'unified', label: '统一视图' },
        { value: 'split', label: '并排对比' },
      ],
    },
  },
  {
    key: 'diff.ignoreWhitespace',
    category: 'diff',
    title: '忽略空白字符差异 (-w)',
    description: '开启后自动向 git diff / git show 传入 -w，过滤纯缩进、行尾空格导致的噪音变更。',
    keywords: 'diff whitespace -w 忽略 空白 缩进 空格',
    control: { kind: 'boolean' },
  },
  {
    key: 'diff.maxFileSizeKB',
    category: 'diff',
    title: '单文件 Diff 保护阈值',
    description: '超过该体积的单个变更文件将自动降级保护，避免超大生成文件或锁文件拖慢渲染（范围 64–4096 KB）。',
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
    title: '拉取 (Pull) 合并策略',
    description: '点击侧边栏「拉取」按钮时附加的合并参数；选「跟随仓库配置」则完全尊重 git config 设置。',
    keywords: 'pull rebase ff-only sync merge 拉取 变基 快进 同步',
    control: {
      kind: 'enum',
      options: [
        { value: 'default', label: '跟随仓库配置' },
        { value: 'rebase', label: '变基 (--rebase)' },
        { value: 'ff-only', label: '仅快进 (--ff-only)' },
      ],
    },
  },
  {
    key: 'sync.autoFetchIntervalMinutes',
    category: 'sync',
    title: '后台定时抓取 (Auto Fetch)',
    description: '按固定间隔静默执行 git fetch --all --prune 以刷新远程落后/领先计数（↓N）；设为 0 表示关闭。',
    keywords: 'fetch auto sync interval 定时 抓取 远程 同步',
    control: {
      kind: 'number',
      min: 0,
      max: 120,
      step: 5,
      unit: '分钟',
      presets: [
        { value: 0, label: '关闭' },
        { value: 5, label: '5 分钟' },
        { value: 10, label: '10 分钟' },
        { value: 15, label: '15 分钟' },
        { value: 30, label: '30 分钟' },
      ],
    },
  },
  {
    key: 'worktree.copyIgnoredFiles',
    category: 'sync',
    title: '新建工作树自动复制的忽略文件',
    description: '创建新 Worktree 时自动从当前工作树拷贝这些未被 Git 跟踪的本地配置/索引文件（支持文件或目录路径）。',
    keywords: 'worktree copy ignored clangd env compile_commands 工作树 复制 忽略文件',
    control: {
      kind: 'stringList',
      placeholder: '输入相对路径，例如 .env.local 或 .vscode/settings.json',
    },
  },

  // 5. Status Bar & System
  {
    key: 'statusBar.showWorktree',
    category: 'system',
    title: '状态栏显示「工作树」入口',
    description: '在 VS Code 底部状态栏左侧显示当前工作树名称及快速切换入口。',
    keywords: 'statusbar worktree 状态栏 工作树',
    control: { kind: 'boolean' },
  },
  {
    key: 'statusBar.showDiff',
    category: 'system',
    title: '状态栏显示「合并差异」入口',
    description: '在底部状态栏显示未提交改动数量并一键打开合并差异查看器。',
    keywords: 'statusbar diff 状态栏 合并差异',
    control: { kind: 'boolean' },
  },
  {
    key: 'statusBar.showLog',
    category: 'system',
    title: '状态栏显示「Git 日志」入口',
    description: '在底部状态栏显示独立窗口三栏 Git 日志的快捷打开入口。',
    keywords: 'statusbar log 状态栏 日志',
    control: { kind: 'boolean' },
  },
  {
    key: 'autoRefresh.enabled',
    category: 'system',
    title: '工作区实时文件监听与自动刷新',
    description: '自动监听工作区磁盘变动与窗口聚焦并刷新更改列表（已自动过滤 .gitignore 产物）；超大仓库如需省电可关闭改为手动刷新。',
    keywords: 'watch auto refresh filesystem 实时 监听 自动刷新',
    control: { kind: 'boolean' },
  },
  {
    key: 'git.path',
    category: 'system',
    title: '自定义 Git 可执行文件路径',
    description: '留空时自动使用系统 PATH 中的 git；适用于 Windows 便携版 Git 或 macOS 多版本 Homebrew Git。',
    keywords: 'git path executable binary windows mac 路径 可执行文件',
    control: {
      kind: 'gitPath',
      placeholder: '留空使用系统 PATH（例如 /opt/homebrew/bin/git 或 C:\\Program Files\\Git\\bin\\git.exe）',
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
}: {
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
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, Math.round(parsed)));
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
          title="执行 git --version 验证当前路径是否可用"
          onClick={() => {
            commit();
            onProbe(draft.trim());
          }}
        >
          <i class={`codicon ${probing ? 'codicon-loading codicon-modifier-spin' : 'codicon-beaker'}`} />
          <span>{probing ? '检测中…' : '检测 Git'}</span>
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

function StringListControl({
  autolinks,
  items,
  placeholder,
  onChange,
}: {
  autolinks: boolean;
  items: string[];
  placeholder: string;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState('');

  const invalid = autolinks && draft.trim() && !parseAutoLink(draft.trim());
  const full = autolinks && items.length >= 20;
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
          <span class="wg-set-list-empty">{autolinks ? '当前仅识别内置的工单和合并请求引用' : '当前未配置自动复制项'}</span>
        ) : (
          items.map((item) => (
            <span key={item} class="wg-set-chip">
              <span class="wg-set-chip-text">{item}</span>
              <button
                type="button"
                class="wg-set-chip-remove"
                title={`移除 ${item}`}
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
          <span>添加</span>
        </button>
      </div>
      {invalid && <span class="wg-stat-del">请检查正则、HTTPS 地址和捕获组。请使用简单规则，避免重复分组。</span>}
      {full && <span class="wg-set-list-empty">最多可添加 20 条规则</span>}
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
    <div class="wg-set-theme-grid" role="radiogroup" aria-label="分支图颜色主题">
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
                  <span class="wg-set-theme-en">{theme.enName}</span>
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
  const [activeCategory, setActiveCategory] = useState<CategoryId>('all');
  const [searchQuery, setSearchQuery] = useState('');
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
        counts[def.category] += 1;
      }
    }
    return counts;
  }, [snapshot, scope]);

  const queryLower = searchQuery.trim().toLowerCase();

  const filteredDefs = useMemo(() => {
    return SETTING_DEFINITIONS.filter((def) => {
      if (!queryLower && activeCategory !== 'all' && def.category !== activeCategory) {
        return false;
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
  }, [activeCategory, queryLower]);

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
    return <div class="wg-set-loading">正在加载 GitSlate 设置…</div>;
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
              <div class="wg-set-title">GitSlate 设置</div>
              <div class="wg-set-subtitle">
                {scope === 'workspace'
                  ? `当前工作区（${snapshot.workspaceName ?? 'Workspace'}）· 写入 .vscode/settings.json`
                  : '全局设置（用户）· 与 VS Code settings.json 双向实时同步'}
              </div>
            </div>
          </div>

          <div class="wg-set-header-controls">
            <div class="wg-set-scope-seg" role="tablist" aria-label="设置作用域">
              <button
                type="button"
                role="tab"
                aria-selected={scope === 'global'}
                class={`wg-set-scope-btn${scope === 'global' ? ' active' : ''}`}
                onClick={() => switchScope('global')}
              >
                <i class="codicon codicon-account" />
                <span>全局 (用户)</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope === 'workspace'}
                disabled={!snapshot.hasWorkspace}
                title={
                  snapshot.hasWorkspace
                    ? `仅作用于当前工作区：${snapshot.workspaceName ?? ''}`
                    : '请先打开工作区文件夹以配置工作区级设置'
                }
                class={`wg-set-scope-btn${scope === 'workspace' ? ' active' : ''}`}
                onClick={() => switchScope('workspace')}
              >
                <i class="codicon codicon-folder" />
                <span>当前工作区</span>
              </button>
            </div>

            <button
              type="button"
              class="wg-set-header-btn"
              aria-label="打开设置 JSON"
              title={`在编辑器中打开${scope === 'workspace' ? '工作区' : '用户'} settings.json`}
              onClick={() => vscode.postMessage({ type: 'openNativeJson', scope })}
            >
              <i class="codicon codicon-json" />
              <span>打开 JSON</span>
            </button>

            <button
              type="button"
              class="wg-set-header-btn danger"
              aria-label="恢复默认设置"
              disabled={modifiedByCategory.all === 0}
              title={`清除${scope === 'workspace' ? '当前工作区' : '全局'}所有自定义设置并恢复默认`}
              onClick={() => vscode.postMessage({ type: 'resetAll', scope })}
            >
              <i class="codicon codicon-discard" />
              <span>恢复默认</span>
            </button>
          </div>
        </div>

        <div class="wg-set-search-bar">
          <i class="codicon codicon-search" />
          <input
            ref={searchInputRef}
            type="text"
            class="wg-set-search-input"
            placeholder="搜索设置、功能或配置键…"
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
              title="清除搜索"
              onClick={() => {
                setSearchQuery('');
                searchInputRef.current?.focus();
              }}
            >
              <i class="codicon codicon-close" />
            </button>
          )}
          <span class="wg-set-search-count">
            {filteredDefs.length} / {SETTING_DEFINITIONS.length}
          </span>
        </div>
      </header>

      <div class="wg-set-body">
        <aside class="wg-set-nav" aria-label="设置分类">
          <button
            type="button"
            class={`wg-set-nav-item${activeCategory === 'all' && !queryLower ? ' active' : ''}`}
            onClick={() => {
              setActiveCategory('all');
              setSearchQuery('');
            }}
          >
            <i class="codicon codicon-list-flat" />
            <span class="wg-set-nav-label">全部设置</span>
            {modifiedByCategory.all > 0 && (
              <span class="wg-set-nav-badge" title={`${modifiedByCategory.all} 项已修改`}>
                {modifiedByCategory.all}
              </span>
            )}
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
                <span class="wg-set-nav-badge" title={`${modifiedByCategory[cat.id]} 项已修改`}>
                  {modifiedByCategory[cat.id]}
                </span>
              )}
            </button>
          ))}
        </aside>

        <main class="wg-set-content">
          <div class="wg-set-inner">
            {visibleSections.length === 0 ? (
              <div class="wg-set-empty">
                <i class="codicon codicon-search" />
                <div>未找到匹配「{searchQuery}」的设置项</div>
                <button
                  type="button"
                  class="wg-set-action-btn"
                  onClick={() => setSearchQuery('')}
                >
                  清除搜索条件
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
                          summary: 'feat(config): 将应用配置迁移到 YAML 并接入 qyg 同步工具',
                          formattedDate: sampleFormattedDate(dateFormat),
                          isUncommitted: false,
                        },
                        { format, maxSummaryLength, showUncommitted },
                      );
                      return (
                        <div class="wg-blame-preview-box">
                          <div class="wg-blame-preview-head">
                            <span class="wg-blame-preview-label">实时效果预览</span>
                            <span class="wg-blame-preview-meta">
                              {enabled ? `${fontStyle === 'italic' ? '斜体' : '常规'} · ${opacity}% · ${marginCh}ch` : '已关闭'}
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
                                  title="恢复该项默认值"
                                  onClick={() => resetSetting(def.key)}
                                >
                                  <i class="codicon codicon-discard" />
                                  <span>重置</span>
                                </button>
                              )}
                              {overriddenInOtherScope && (
                                <button
                                  type="button"
                                  class="wg-set-other-scope-pill"
                                  title={
                                    scope === 'global'
                                      ? '该项在当前工作区有覆盖值，点击切换到工作区查看'
                                      : '该项在全局设置中已有自定义值'
                                  }
                                  onClick={() =>
                                    switchScope(scope === 'global' ? 'workspace' : 'global')
                                  }
                                >
                                  {scope === 'global' ? '工作区已覆盖' : '继承全局自定义'}
                                </button>
                              )}
                            </div>
                            <div class="wg-set-row-desc">{def.description}</div>
                          </div>

                          <div class="wg-set-row-ctrl">
                            {def.control.kind === 'boolean' && (
                              <button
                                type="button"
                                role="switch"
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
                                autolinks={def.key === 'autolinks'}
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
