import type { CommitMode, DiffLayoutMode, FileViewMode } from './protocol.js';
import { BRANCH_COLOR_THEME_IDS, type BranchColorThemeId } from './branchThemes.js';

export type ActivityBadgeMode = 'all' | 'active' | 'off';
export type TimelineDefaultScope = 'auto' | 'all' | 'current';
export type BlameDateFormat = 'short' | 'relative' | 'iso';
export type BlameDisplayFormat = 'full' | 'hashFull' | 'compact' | 'authorOnly' | 'summaryOnly';
export type BlameFontStyle = 'normal' | 'italic';
export type DiffScopeMode = 'single' | 'all';
export type PullStrategy = 'default' | 'rebase' | 'ff-only';
export type SettingsScope = 'global' | 'workspace';

export interface GitSlateSettings {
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
    case 'autolinks':
    case 'worktree.copyIgnoredFiles': {
      if (!Array.isArray(raw)) {
        return [...(key === 'autolinks' ? DEFAULT_SETTINGS.autolinks : DEFAULT_SETTINGS['worktree.copyIgnoredFiles'])] as GitSlateSettings[K];
      }
      const cleaned = Array.from(
        new Set(
          raw
            .filter((item): item is string => typeof item === 'string')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      );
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
  if (key === 'worktree.copyIgnoredFiles' || key === 'autolinks') {
    const arrA = a as string[];
    const arrB = b as string[];
    return arrA.length === arrB.length && arrA.every((v, i) => v === arrB[i]);
  }
  return a === b;
}
