import { tr } from './i18n.js';
import type { CommitMode, DiffLayoutMode, FileViewMode } from './protocol.js';
import { parseAutoLink } from './references.js';
import { BRANCH_COLOR_THEME_IDS, type BranchColorThemeId } from './branchThemes.js';

export type ActivityBadgeMode = 'all' | 'active' | 'off';
export type TimelineDefaultScope = 'auto' | 'all' | 'current';
export type BlameDateFormat = 'short' | 'relative' | 'iso';
export type BlameDisplayFormat = 'full' | 'hashFull' | 'compact' | 'authorOnly' | 'summaryOnly';
export type BlameFontStyle = 'normal' | 'italic';
export type DiffScopeMode = 'single' | 'all';
export type PullStrategy = 'default' | 'rebase' | 'ff-only';
export type SettingsScope = 'global' | 'workspace';

export const SIDEBAR_SECTIONS = ['worktrees', 'submodules', 'shelves', 'stashes', 'branches'] as const;
export const LOG_COLUMNS = ['hash', 'refs', 'author', 'date'] as const;

export interface GitSlateSettings {
  'commit.template': string;
  'commit.defaultList': string;
  'sidebar.hunkPreviewLines': number;
  'sidebar.showShelves': boolean;
  'sidebar.showSubmodules': boolean;
  'sidebar.sectionOrder': string[];
  'sidebar.collapsedSections': string[];
  'graph.pinnedBranches': string[];
  'log.foldLinearHistory': boolean;
  'log.excludedBranches': string[];
  'log.rowHeight': number;
  'log.columns': string[];
  'diff.contextLines': number;
  'diff.wordHighlight': boolean;
  'diff.wrapLines': boolean;
  'inlineBlame.hoverDelay': number;
  'editor.heatmapMode': 'age' | 'author' | 'commit';
  'branches.protectedPatterns': string[];
  'branches.cleanupSelection': 'merged' | 'gone' | 'manual';
  'submodules.openInNewWindow': boolean;
  'appearance.compact': boolean;
  'appearance.animations': boolean;
  'performance.largeRepository': boolean;

  commitMode: CommitMode;
  'commit.wrapColumn': number;
  autolinks: string[];
  'sidebar.defaultViewMode': FileViewMode;
  'sidebar.activityBadge': ActivityBadgeMode;
  'sidebar.showWorktrees': boolean;
  'sidebar.showStashes': boolean;
  'sidebar.showBranches': boolean;
  'sidebar.showTimeline': boolean;
  'sidebar.showInspectTab': boolean;
  'timeline.defaultScope': TimelineDefaultScope;
  'graph.colorTheme': BranchColorThemeId;

  'inlineBlame.enabled': boolean;
  'inlineBlame.hoverDiff': boolean;
  'codeLens.enabled': boolean;
  'inlineBlame.format': BlameDisplayFormat;
  'inlineBlame.dateFormat': BlameDateFormat;
  'inlineBlame.maxSummaryLength': number;
  'inlineBlame.showUncommitted': boolean;
  'inlineBlame.hideOnEmptyLines': boolean;
  'inlineBlame.fontStyle': BlameFontStyle;
  'inlineBlame.opacity': number;
  'inlineBlame.marginCh': number;

  'diff.defaultScope': DiffScopeMode;
  'diff.defaultLayout': DiffLayoutMode;
  'diff.ignoreWhitespace': boolean;
  'diff.maxFileSizeKB': number;

  'sync.pullStrategy': PullStrategy;
  'sync.autoFetchIntervalMinutes': number;
  'worktree.copyIgnoredFiles': string[];

  'statusBar.showWorktree': boolean;
  'statusBar.showDiff': boolean;
  'statusBar.showLog': boolean;
  'autoRefresh.enabled': boolean;
  'git.path': string;
}

export type SettingKey = keyof GitSlateSettings;

export const DEFAULT_SETTINGS: GitSlateSettings = {
  'commit.template': '',
  'commit.defaultList': '',
  'sidebar.hunkPreviewLines': 12,
  'sidebar.showShelves': true,
  'sidebar.showSubmodules': true,
  'sidebar.sectionOrder': [...SIDEBAR_SECTIONS],
  'sidebar.collapsedSections': ['submodules', 'shelves', 'branches'],
  'graph.pinnedBranches': ['main', 'master', 'develop'],
  'log.foldLinearHistory': false,
  'log.excludedBranches': [],
  'log.rowHeight': 24,
  'log.columns': ['refs', 'author', 'date'],
  'diff.contextLines': 3,
  'diff.wordHighlight': true,
  'diff.wrapLines': true,
  'inlineBlame.hoverDelay': 0,
  'editor.heatmapMode': 'age',
  'branches.protectedPatterns': [],
  'branches.cleanupSelection': 'merged',
  'submodules.openInNewWindow': true,
  'appearance.compact': false,
  'appearance.animations': true,
  'performance.largeRepository': false,

  commitMode: 'changelist',
  'commit.wrapColumn': 0,
  autolinks: [],
  'sidebar.defaultViewMode': 'flat',
  'sidebar.activityBadge': 'all',
  'sidebar.showWorktrees': true,
  'sidebar.showStashes': true,
  'sidebar.showBranches': true,
  'sidebar.showTimeline': true,
  'sidebar.showInspectTab': true,
  'timeline.defaultScope': 'auto',
  'graph.colorTheme': 'adaptive',

  'inlineBlame.enabled': true,
  'inlineBlame.hoverDiff': true,
  'codeLens.enabled': false,
  'inlineBlame.format': 'full',
  'inlineBlame.dateFormat': 'short',
  'inlineBlame.maxSummaryLength': 64,
  'inlineBlame.showUncommitted': true,
  'inlineBlame.hideOnEmptyLines': false,
  'inlineBlame.fontStyle': 'normal',
  'inlineBlame.opacity': 100,
  'inlineBlame.marginCh': 4,

  'diff.defaultScope': 'single',
  'diff.defaultLayout': 'unified',
  'diff.ignoreWhitespace': false,
  'diff.maxFileSizeKB': 512,

  'sync.pullStrategy': 'default',
  'sync.autoFetchIntervalMinutes': 0,
  'worktree.copyIgnoredFiles': ['.clangd', 'compile_commands.json', '.env'],

  'statusBar.showWorktree': true,
  'statusBar.showDiff': true,
  'statusBar.showLog': true,
  'autoRefresh.enabled': true,
  'git.path': '',
};

export const ALL_SETTING_KEYS: readonly SettingKey[] = Object.keys(
  DEFAULT_SETTINGS,
) as SettingKey[];

export interface SettingValueInspection<K extends SettingKey = SettingKey> {
  effective: GitSlateSettings[K];
  globalValue?: GitSlateSettings[K];
  workspaceValue?: GitSlateSettings[K];
}

export type SettingsInspectionMap = {
  [K in SettingKey]: SettingValueInspection<K>;
};

export interface SettingsPanelSnapshot {
  scope: SettingsScope;
  hasWorkspace: boolean;
  workspaceName: string | null;
  values: SettingsInspectionMap;
}

export function isSettingKey(key: string): key is SettingKey {
  return Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key);
}

export function listItemProblem(key: SettingKey, value: string): string | undefined {
  if (key === 'autolinks' && !parseAutoLink(value)) {
    return tr('请检查正则、HTTPS 地址和捕获组。请使用简单规则，避免重复分组。');
  }
  if (key === 'worktree.copyIgnoredFiles' && /^(?:[\\/]|[a-z]:)|(?:^|[\\/])(?:\.\.?|\.git)(?:[\\/]|$)|\0/i.test(value)) {
    return tr('请使用仓库内的相对路径，不能包含 .、.. 或 .git 路径段。');
  }
  if (key === 'branches.protectedPatterns' || key === 'graph.pinnedBranches' || key === 'log.excludedBranches') {
    let name = value;
    if (key === 'branches.protectedPatterns') name = name.replace(/\/\*$/, '');
    if (key === 'log.excludedBranches') name = name.replace(/^refs\/(?:heads|remotes)\//, '');
    if (!name || name.startsWith('refs/') || name.startsWith('-') || name === 'HEAD' ||
        /[\x00-\x20\x7f~^:?*\\[]|\.\.|@\{|\.$/.test(name) ||
        name.split('/').some((part) => !part || part.startsWith('.') || part.endsWith('.lock'))) {
      return key === 'branches.protectedPatterns'
        ? tr('请填写分支名或以 /* 结尾的前缀，例如 hotfix/*。')
        : tr('请填写有效的分支名，不能包含空格或通配符。');
    }
  }
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function pickEnum<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw)
    ? (raw as T)
    : fallback;
}

export function sanitizeSettingValue<K extends SettingKey>(
  key: K,
  raw: unknown,
): GitSlateSettings[K] {
  switch (key) {
    case 'sidebar.showShelves':
    case 'sidebar.showSubmodules':
    case 'log.foldLinearHistory':
    case 'diff.wordHighlight':
    case 'diff.wrapLines':
    case 'submodules.openInNewWindow':
    case 'appearance.compact':
    case 'appearance.animations':
    case 'performance.largeRepository':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS[key]) as GitSlateSettings[K];
    case 'commit.template':
      return (typeof raw === 'string' ? raw : '') as GitSlateSettings[K];
    case 'commit.defaultList':
      return (typeof raw === 'string' ? raw.trim() : '') as GitSlateSettings[K];
    case 'sidebar.hunkPreviewLines':
      return clampInt(raw, 1, 60, DEFAULT_SETTINGS['sidebar.hunkPreviewLines']) as GitSlateSettings[K];
    case 'log.rowHeight':
      return clampInt(raw, 20, 40, DEFAULT_SETTINGS['log.rowHeight']) as GitSlateSettings[K];
    case 'diff.contextLines':
      return clampInt(raw, 1, 30, DEFAULT_SETTINGS['diff.contextLines']) as GitSlateSettings[K];
    case 'inlineBlame.hoverDelay':
      return clampInt(raw, 0, 2000, DEFAULT_SETTINGS['inlineBlame.hoverDelay']) as GitSlateSettings[K];
    case 'editor.heatmapMode':
      return pickEnum(raw, ['age', 'author', 'commit'] as const, DEFAULT_SETTINGS['editor.heatmapMode']) as GitSlateSettings[K];
    case 'branches.cleanupSelection':
      return pickEnum(raw, ['merged', 'gone', 'manual'] as const, DEFAULT_SETTINGS['branches.cleanupSelection']) as GitSlateSettings[K];
    case 'commit.wrapColumn':
      return (Number(raw) > 0 ? clampInt(raw, 20, 120, 0) : 0) as GitSlateSettings[K];
    case 'commitMode':
      return pickEnum(raw, ['changelist', 'staged'] as const, DEFAULT_SETTINGS.commitMode) as GitSlateSettings[K];
    case 'sidebar.defaultViewMode':
      return pickEnum(raw, ['flat', 'tree'] as const, DEFAULT_SETTINGS['sidebar.defaultViewMode']) as GitSlateSettings[K];
    case 'sidebar.activityBadge':
      return pickEnum(raw, ['all', 'active', 'off'] as const, DEFAULT_SETTINGS['sidebar.activityBadge']) as GitSlateSettings[K];
    case 'sidebar.showWorktrees':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['sidebar.showWorktrees']) as GitSlateSettings[K];
    case 'sidebar.showStashes':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['sidebar.showStashes']) as GitSlateSettings[K];
    case 'sidebar.showBranches':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['sidebar.showBranches']) as GitSlateSettings[K];
    case 'sidebar.showTimeline':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['sidebar.showTimeline']) as GitSlateSettings[K];
    case 'sidebar.showInspectTab':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['sidebar.showInspectTab']) as GitSlateSettings[K];
    case 'timeline.defaultScope':
      return pickEnum(raw, ['auto', 'all', 'current'] as const, DEFAULT_SETTINGS['timeline.defaultScope']) as GitSlateSettings[K];
    case 'graph.colorTheme':
      return pickEnum(raw, BRANCH_COLOR_THEME_IDS, DEFAULT_SETTINGS['graph.colorTheme']) as GitSlateSettings[K];
    case 'inlineBlame.hoverDiff':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS[key]) as GitSlateSettings[K];
    case 'codeLens.enabled':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS[key]) as GitSlateSettings[K];
    case 'inlineBlame.enabled':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['inlineBlame.enabled']) as GitSlateSettings[K];
    case 'inlineBlame.format':
      return pickEnum(
        raw,
        ['full', 'hashFull', 'compact', 'authorOnly', 'summaryOnly'] as const,
        DEFAULT_SETTINGS['inlineBlame.format'],
      ) as GitSlateSettings[K];
    case 'inlineBlame.dateFormat':
      return pickEnum(raw, ['short', 'relative', 'iso'] as const, DEFAULT_SETTINGS['inlineBlame.dateFormat']) as GitSlateSettings[K];
    case 'inlineBlame.maxSummaryLength':
      return clampInt(raw, 20, 160, DEFAULT_SETTINGS['inlineBlame.maxSummaryLength']) as GitSlateSettings[K];
    case 'inlineBlame.showUncommitted':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['inlineBlame.showUncommitted']) as GitSlateSettings[K];
    case 'inlineBlame.hideOnEmptyLines':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['inlineBlame.hideOnEmptyLines']) as GitSlateSettings[K];
    case 'inlineBlame.fontStyle':
      return pickEnum(raw, ['normal', 'italic'] as const, DEFAULT_SETTINGS['inlineBlame.fontStyle']) as GitSlateSettings[K];
    case 'inlineBlame.opacity':
      return clampInt(raw, 20, 100, DEFAULT_SETTINGS['inlineBlame.opacity']) as GitSlateSettings[K];
    case 'inlineBlame.marginCh':
      return clampInt(raw, 2, 16, DEFAULT_SETTINGS['inlineBlame.marginCh']) as GitSlateSettings[K];
    case 'diff.defaultScope':
      return pickEnum(raw, ['single', 'all'] as const, DEFAULT_SETTINGS['diff.defaultScope']) as GitSlateSettings[K];
    case 'diff.defaultLayout':
      return pickEnum(raw, ['unified', 'split'] as const, DEFAULT_SETTINGS['diff.defaultLayout']) as GitSlateSettings[K];
    case 'diff.ignoreWhitespace':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['diff.ignoreWhitespace']) as GitSlateSettings[K];
    case 'diff.maxFileSizeKB':
      return clampInt(raw, 64, 4096, DEFAULT_SETTINGS['diff.maxFileSizeKB']) as GitSlateSettings[K];
    case 'sync.pullStrategy':
      return pickEnum(raw, ['default', 'rebase', 'ff-only'] as const, DEFAULT_SETTINGS['sync.pullStrategy']) as GitSlateSettings[K];
    case 'sync.autoFetchIntervalMinutes':
      return clampInt(raw, 0, 120, DEFAULT_SETTINGS['sync.autoFetchIntervalMinutes']) as GitSlateSettings[K];
    case 'sidebar.sectionOrder':
    case 'sidebar.collapsedSections':
    case 'graph.pinnedBranches':
    case 'log.excludedBranches':
    case 'log.columns':
    case 'branches.protectedPatterns':
    case 'autolinks':
    case 'worktree.copyIgnoredFiles': {
      if (!Array.isArray(raw)) {
        return [...(DEFAULT_SETTINGS[key] as string[])] as GitSlateSettings[K];
      }
      const cleaned = Array.from(
        new Set(
          raw
            .filter((item): item is string => typeof item === 'string')
            .map((s) => s.trim())
            .filter((value) => value && !listItemProblem(key, value)),
        ),
      );
      if (key === 'sidebar.sectionOrder' || key === 'sidebar.collapsedSections') {
        const sections = cleaned.filter((s) => SIDEBAR_SECTIONS.some((id) => id === s));
        if (key === 'sidebar.sectionOrder') sections.push(...SIDEBAR_SECTIONS.filter((id) => !sections.includes(id)));
        return sections as GitSlateSettings[K];
      }
      if (key === 'log.columns') return cleaned.filter((s) => LOG_COLUMNS.some((id) => id === s)) as GitSlateSettings[K];
      if (key === 'graph.pinnedBranches') return cleaned.slice(0, 6) as GitSlateSettings[K];
      if (key === 'autolinks') return cleaned.slice(0, 20) as GitSlateSettings[K];
      return cleaned as GitSlateSettings[K];
    }
    case 'statusBar.showWorktree':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['statusBar.showWorktree']) as GitSlateSettings[K];
    case 'statusBar.showDiff':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['statusBar.showDiff']) as GitSlateSettings[K];
    case 'statusBar.showLog':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['statusBar.showLog']) as GitSlateSettings[K];
    case 'autoRefresh.enabled':
      return (typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS['autoRefresh.enabled']) as GitSlateSettings[K];
    case 'git.path':
      return (typeof raw === 'string' ? raw.trim() : DEFAULT_SETTINGS['git.path']) as GitSlateSettings[K];
  }
}

export function settingValuesEqual<K extends SettingKey>(
  key: K,
  a: GitSlateSettings[K],
  b: GitSlateSettings[K],
): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return a === b;
}
