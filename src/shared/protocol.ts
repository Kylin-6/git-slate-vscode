import type { RebasePlan, RebaseStep } from './rebase.js';
import type { BranchColorThemeId } from './branchThemes.js';
import type {
  DiffScopeMode,
  GitSlateSettings,
  SettingKey,
  SettingsPanelSnapshot,
  SettingsScope,
} from './settings.js';

export type CommitMode = 'changelist' | 'staged';
export type FileViewMode = 'flat' | 'tree';
export type DiffLayoutMode = 'unified' | 'split';
export type SidebarTab = 'changes' | 'inspect';

export type DisplayStatus = 'M' | 'A' | 'D' | 'R' | 'U' | 'C' | '!';

export interface FileChange {
  path: string;
  origPath?: string;
  indexStatus: string;
  workTreeStatus: string;
  status: DisplayStatus;
  untracked: boolean;
  staged: boolean;
  unstaged: boolean;
  conflicted: boolean;
  additions: number;
  deletions: number;
  isBinary: boolean;
}

export interface WorktreeInfo {
  path: string;
  name: string;
  head: string;
  branch: string | null;
  detached: boolean;
  isMain: boolean;
  isCurrent: boolean;
  isMerged: boolean;
  changeCount: number;
}

export interface LastCommitInfo {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  timestamp: number;
  relativeTime: string;
}

export interface RepoSummary {
  id: string;
  name: string;
  root: string;
}

export type RepoOperationType = 'merge' | 'rebase' | 'cherry-pick' | 'revert';

export interface RepoOperationState {
  type: RepoOperationType;
  label: string;
  canSkip: boolean;
  conflictCount: number;
}

export interface SubmoduleInfo {
  path: string;
  expected: string;
  current?: string;
  dirty: boolean;
  conflicted: boolean;
}

export interface RepoStatusSnapshot {
  hasSubmodules?: boolean;
  repoId: string;
  repoRoot: string;
  repoName: string;
  branch: string;
  headOid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  isDetached: boolean;
  changes: FileChange[];
  untracked: FileChange[];
  worktrees: WorktreeInfo[];
  stashes: GitStashItem[];
  localBranches: GitBranchItem[];
  remoteBranches: GitBranchItem[];
  operationState: RepoOperationState | null;
  lastCommit: LastCommitInfo | null;
  totalAdditions: number;
  totalDeletions: number;
  updatedAt: number;
}

export interface SidebarVisibilityConfig {
  sectionOrder: string[];
  collapsedSections: string[];
  shelves: boolean;
  submodules: boolean;
  worktrees: boolean;
  stashes: boolean;
  branches: boolean;
  timeline: boolean;
  inspectTab: boolean;
}

export interface Shelf {
  ref: string;
  from: string;
  to: string;
  name: string;
  timestamp: number;
}

export interface SplitFile {
  path: string;
  hunks: { key: string; listId: string; selected: boolean }[];
}

export interface SidebarHunk {
  key: string;
  id: string;
  staged: boolean;
  start: number;
  summary: string;
  lines: string[];
  truncated: boolean;
}

export interface ChangeList {
  id: string;
  name: string;
  paths: string[];
}

export interface CommitSidebarState {
  hunkPreviewLines: number;
  commitTemplate: string;
  wrapColumn: number;
  autolinks: string[];
  lists: ChangeList[];
  splitFiles: SplitFile[];
  activeListId: string;
  repos: RepoSummary[];
  activeRepoId: string | null;
  snapshot: RepoStatusSnapshot | null;
  commitMode: CommitMode;
  viewMode: FileViewMode;
  selectedPaths: string[];
  draftMessage: string;
  amend: boolean;
  busy: boolean;
  busyMessage?: string;
  toast?: { type: 'info' | 'error'; text: string };
  timeline: TimelineSidebarState;
  inspect: InspectSidebarState;
  sidebarVisibility: SidebarVisibilityConfig;
  branchColorTheme?: BranchColorThemeId;
}

export type CommitWebviewMessage =
  | { type: 'openReference'; reference: string }
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'selectRepo'; repoId: string }
  | { type: 'setCommitMode'; mode: CommitMode }
  | { type: 'setViewMode'; mode: FileViewMode }
  | { type: 'moveHunk'; repoId: string; path: string; listId: string; id: string }
  | { type: 'readHunks'; repoId: string; path: string; staged?: boolean; request: number }
  | { type: 'hunk'; repoId: string; path: string; staged: boolean; id: string; action: 'stage' | 'unstage' | 'discard' | 'shelve' | 'export' }
  | { type: 'submodules'; repoId: string; action: 'list' | 'add' | 'manage'; path?: string }
  | { type: 'readShelves'; repoId: string }
  | { type: 'shelf'; repoId: string; ref: string; action: 'show' | 'compare' | 'restore' | 'drop' | 'export' }
  | { type: 'importPatch' }
  | { type: 'changeList'; repoId: string; action: 'create' | 'rename' | 'remove' | 'activate' | 'move' | 'stash' | 'export' | 'shelve'; listId?: string; paths?: string[] }
  | { type: 'toggleSelect'; repoId: string; listId: string; paths: string[]; selected: boolean }
  | { type: 'setSelectedPaths'; paths: string[] }
  | { type: 'updateDraft'; repoId: string; listId: string; message: string }
  | { type: 'setAmend'; repoId: string; listId: string; amend: boolean }
  | { type: 'commit'; repoId: string; listId: string; headOid: string | null; branch: string | null; mode: CommitMode; message: string; push: boolean; amend: boolean; paths: string[] }
  | { type: 'undoLastCommit' }
  | { type: 'syncAction'; action: 'publish' | 'push' | 'pull' | 'fetch' }
  | { type: 'stagePaths'; paths: string[] }
  | { type: 'unstagePaths'; paths: string[] }
  | { type: 'discardPaths'; paths: string[]; untracked?: boolean }
  | { type: 'addToGitignore'; path: string }
  | { type: 'openFile'; path: string }
  | { type: 'openCombinedDiff'; focusPath?: string; stagedOnly?: boolean }
  | { type: 'openCommitDiff'; hash: string }
  | { type: 'openGitLog'; pathFilter?: string; branchFilter?: string }
  | { type: 'openFileHistory'; path: string }
  | { type: 'cleanupBranches' }
  | { type: 'switchBranchQuickPick' }
  | { type: 'branchCheckout'; name: string; isRemote?: boolean }
  | { type: 'branchCreate'; fromRef?: string }
  | { type: 'branchDelete'; name: string }
  | { type: 'branchRename'; name: string }
  | { type: 'branchMerge'; name: string }
  | { type: 'branchRebase'; name: string }
  | { type: 'openMergeEditor'; path: string }
  | { type: 'conflictAction'; opType: RepoOperationType; action: 'continue' | 'skip' | 'abort' }
  | { type: 'stashCreate' }
  | { type: 'stashApply'; ref: string }
  | { type: 'stashPop'; ref: string }
  | { type: 'stashDrop'; ref: string }
  | { type: 'openWorktree'; worktreePath: string; newWindow: boolean }
  | { type: 'createWorktree' }
  | { type: 'removeWorktree'; worktreePath: string }
  | { type: 'pruneWorktrees' }
  | { type: 'copyText'; text: string }
  | { type: 'timelineSelectBranch' }
  | { type: 'timelineToggleAll' }
  | { type: 'timelineRefresh' }
  | { type: 'timelineLoadMore' }
  | { type: 'timelineOpenCommitDiff'; hash: string }
  | { type: 'timelineOpenRangeDiff'; fromHash: string; toHash?: string }
  | { type: 'timelineOpenInGitLog'; hash: string }
  | { type: 'timelineCheckout'; ref: string }
  | { type: 'timelineCreateBranch'; hash: string }
  | { type: 'timelineCherryPick'; hash: string }
  | { type: 'timelineRevert'; hash: string }
  | { type: 'timelineReset'; hash: string; mode: ResetMode }
  | { type: 'timelineCreateTag'; hash: string }
  | { type: 'openGuide' }
  | { type: 'openSettings' }
  | { type: 'inspectSetActive'; active: boolean }
  | { type: 'inspectTogglePin' }
  | { type: 'inspectRefresh' }
  | { type: 'inspectLoadMoreHistory' }
  | { type: 'inspectSelectCommit'; hash: string | null }
  | { type: 'inspectLoadLineHistory'; startLine?: number; endLine?: number }
  | { type: 'inspectOpenCommitDiff'; hash: string; focusPath?: string }
  | { type: 'inspectCompareCommits'; fromHash: string; toHash: string; focusPath?: string }
  | { type: 'inspectCompareWithWorking'; hash: string; focusPath?: string }
  | { type: 'inspectOpenSnapshot'; hash: string; pathAtCommit: string }
  | { type: 'inspectRestoreFile'; hash: string; pathAtCommit: string; currentRelPath: string }
  | { type: 'inspectOpenInGitLog'; hash?: string; pathFilter?: string }
  | { type: 'inspectOpenFile'; path: string };

export type ExtToCommitWebviewMessage =
  | { type: 'hunks'; request: number; hunks: SidebarHunk[]; error?: string }
  | { type: 'submodules'; repoId: string; modules: SubmoduleInfo[]; error?: string }
  | { type: 'shelves'; repoId: string; shelves: Shelf[]; reveal?: boolean }
  | { type: 'state'; state: CommitSidebarState }
  | { type: 'inspectPatch'; changes: Partial<InspectSidebarState> }
  | { type: 'switchTab'; tab: SidebarTab }
  | { type: 'toast'; level: 'info' | 'error'; text: string };

export interface DiffLine {
  type: 'context' | 'add' | 'delete' | 'noNewline';
  content: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface DiffHunk {
  id: string;
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface DiffFile {
  path: string;
  origPath?: string;
  status: DisplayStatus;
  isBinary: boolean;
  isTooLarge: boolean;
  sizeKB?: number;
  isUntracked: boolean;
  staged: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
  deferred?: { revision: number; rows: number };
}

export interface CombinedDiffPayload {
  repoRoot: string;
  title: string;
  subtitle: string;
  mode: 'working' | 'staged' | 'commit' | 'range';
  commitHash?: string;
  compareToHash?: string;
  focusPath?: string;
  defaultLayout: DiffLayoutMode;
  defaultScope?: DiffScopeMode;
  files: DiffFile[];
  totalAdditions: number;
  totalDeletions: number;
}

export type DiffWebviewMessage =
  | { type: 'loadFile'; revision: number; index: number }
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'openFileAtLine'; path: string; line: number }
  | { type: 'stageHunk'; filePath: string; hunkId: string; staged: boolean }
  | { type: 'discardHunk'; filePath: string; hunkId: string; staged: boolean }
  | { type: 'stageLines'; filePath: string; hunkId: string; lineIndices: number[]; staged: boolean }
  | { type: 'discardLines'; filePath: string; hunkId: string; lineIndices: number[]; staged: boolean }
  | { type: 'stageFile'; filePath: string; staged: boolean }
  | { type: 'discardFile'; filePath: string; isUntracked: boolean };

export type ExtToDiffWebviewMessage =
  | { type: 'file'; revision: number; index: number; file: DiffFile }
  | { type: 'payload'; payload: CombinedDiffPayload }
  | { type: 'diffDisplay'; wrapLines: boolean; wordHighlight: boolean }
  | { type: 'syntaxTheme'; vars: Record<string, string> }
  | { type: 'focusFile'; path: string }
  | { type: 'toast'; level: 'info' | 'error'; text: string };

// ===== Phase 2: Git Log Panel Protocol =====

export type DateFilterPreset = 'all' | 'today' | '7d' | '30d' | '1y';

export interface GitLogFilter {
  excludedRefs?: string[];
  search: string;
  branch: string; // '' = all branches
  author: string; // '' = all authors
  date: DateFilterPreset;
  path: string; // '' = all paths
}

export interface GitBranchItem {
  name: string;
  fullName: string;
  commitHash: string;
  isCurrent: boolean;
  isRemote: boolean;
  upstream?: string;
  ahead: number;
  behind: number;
}

export interface GitTagItem {
  name: string;
  commitHash: string;
}

export interface GitStashItem {
  ref: string; // e.g. stash@{0}
  hash: string;
  message: string;
  relativeTime: string;
}

export interface GitRefsSummary {
  localBranches: GitBranchItem[];
  remoteBranches: GitBranchItem[];
  tags: GitTagItem[];
  stashes: GitStashItem[];
  authors: string[];
}

export interface GitLogRefBadge {
  name: string;
  type: 'head' | 'local' | 'remote' | 'tag';
  isCurrent?: boolean;
}

export interface DagEdge {
  fromLane: number;
  toLane: number;
  colorIndex: number;
}

export interface DagRowLayout {
  lane: number;
  colorIndex: number;
  maxLanes: number;
  incoming: DagEdge[];
  outgoing: DagEdge[];
  passThrough: DagEdge[];
}

export interface GitLogCommitRow {
  hash: string;
  shortHash: string;
  parents: string[];
  subject: string;
  author: string;
  authorMail: string;
  timestamp: number;
  relativeTime: string;
  refs: GitLogRefBadge[];
  dag: DagRowLayout;
}

export interface CommitChangedFile {
  path: string;
  origPath?: string;
  status: DisplayStatus;
  additions: number;
  deletions: number;
  isBinary: boolean;
}

export interface CommitDetail {
  hash: string;
  shortHash: string;
  parents: string[];
  subject: string;
  body: string;
  author: string;
  authorMail: string;
  timestamp: number;
  exactTime: string;
  relativeTime: string;
  containingBranches: string[];
  refs: GitLogRefBadge[];
  files: CommitChangedFile[];
  totalAdditions: number;
  totalDeletions: number;
}

export interface RangeCompareDetail {
  fromHash: string;
  fromShortHash: string;
  toHash: string;
  toShortHash: string;
  files: CommitChangedFile[];
  totalAdditions: number;
  totalDeletions: number;
}

export interface GitLogPanelState {
  columns: string[];
  rowHeight: number;
  foldLinearHistory: boolean;
  autolinks: string[];
  repos: RepoSummary[];
  activeRepoId: string | null;
  repoRoot: string | null;
  repoName: string;
  refs: GitRefsSummary;
  filter: GitLogFilter;
  commits: GitLogCommitRow[];
  hasMore: boolean;
  totalLoaded: number;
  totalCount: number | null;
  uncommittedCount: number;
  uncommittedFiles: FileChange[];
  loading: boolean;
  loadingMore: boolean;
  highlightHash?: string;
  branchColorTheme?: BranchColorThemeId;
}

export type ResetMode = 'soft' | 'mixed' | 'hard';

export type BatchAction = 'cherry-pick' | 'revert' | 'squash' | 'diff' | 'export' | 'messages' | 'hashes';

export type LogWebviewMessage =
  | { type: 'pickFile'; repoId: string; hash: string; path: string }
  | { type: 'exportCommit'; repoId: string; hash: string }
  | { type: 'batch'; repoId: string; action: BatchAction; hashes: string[] }
  | { type: 'prepareRebase'; repoId: string; hash: string; reword?: boolean }
  | { type: 'applyRebase'; repoId: string; steps: RebaseStep[] }
  | { type: 'createFixup'; repoId: string; hash: string }
  | { type: 'openReference'; reference: string }
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'selectRepo'; repoId: string }
  | { type: 'recoverHistory'; repoId: string }
  | { type: 'pickExcludedBranches' }
  | { type: 'setFilter'; filter: GitLogFilter }
  | { type: 'loadMore' }
  | { type: 'selectCommit'; hash: string }
  | { type: 'compareCommits'; hashA: string; hashB: string }
  | { type: 'openCommitDiff'; hash: string; focusPath?: string }
  | { type: 'openRangeDiff'; fromHash: string; toHash?: string; focusPath?: string }
  | { type: 'openWorkingDiff'; focusPath?: string }
  | { type: 'openFile'; path: string }
  | { type: 'checkout'; ref: string }
  | { type: 'createBranch'; hash: string }
  | { type: 'cherryPick'; hash: string }
  | { type: 'revert'; hash: string }
  | { type: 'reset'; hash: string; mode: ResetMode }
  | { type: 'createTag'; hash: string }
  | { type: 'stashApply'; ref: string }
  | { type: 'stashPop'; ref: string }
  | { type: 'stashDrop'; ref: string }
  | { type: 'copyText'; text: string };

export type ExtToLogWebviewMessage =
  | { type: 'rebasePlan'; plan: RebasePlan | null }
  | { type: 'rebaseBusy'; busy: boolean }
  | { type: 'totalCount'; count: number }
  | { type: 'state'; state: GitLogPanelState }
  | { type: 'commitDetail'; detail: CommitDetail }
  | { type: 'rangeDetail'; detail: RangeCompareDetail }
  | { type: 'focusCommit'; hash: string }
  | { type: 'toast'; level: 'info' | 'error'; text: string };

// ===== Sidebar Timeline View Protocol =====

export type TimelineBranchScope = 'auto' | 'all' | 'current' | string;

export interface TimelineSidebarState {
  branchScope: TimelineBranchScope;
  baseCommitHash: string | null;
  commits: GitLogCommitRow[];
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
}

// ===== Sidebar File Inspect Protocol =====

export interface FileOwnershipAuthor {
  name: string;
  lines: number;
  percent: number;
  isUncommitted?: boolean;
}

export interface FileOwnershipStats {
  totalLines: number;
  committedLines: number;
  uncommittedLines: number;
  authors: FileOwnershipAuthor[];
}

export interface FileHistoryItem {
  hash: string;
  shortHash: string;
  author: string;
  authorMail: string;
  timestamp: number;
  relativeTime: string;
  exactTime: string;
  subject: string;
  status: DisplayStatus;
  pathAtCommit: string;
  origPath?: string;
  additions: number;
  deletions: number;
  isBinary: boolean;
}

export interface LineHistoryDiffLine {
  type: 'hunk' | 'add' | 'delete' | 'context';
  text: string;
}

export interface LineHistoryEntry {
  hash: string;
  shortHash: string;
  author: string;
  authorMail: string;
  timestamp: number;
  relativeTime: string;
  exactTime: string;
  subject: string;
  diffLines: LineHistoryDiffLine[];
}

export interface InspectActiveFile {
  repoRoot: string;
  repoName: string;
  relPath: string;
  fileName: string;
  dir: string;
  fsPath: string;
  isDirty: boolean;
}

export interface InspectLineBlame {
  lineStart: number;
  lineEnd: number;
  hash: string;
  shortHash: string;
  author: string;
  authorMail: string;
  authorTime: number;
  relativeTime: string;
  exactTime: string;
  summary: string;
  isUncommitted: boolean;
}

export interface InspectSidebarState {
  activeFile: InspectActiveFile | null;
  pinned: boolean;
  lineBlame: InspectLineBlame | null;
  selectedCommitHash: string | null;
  selectedCommitDetail: CommitDetail | null;
  loadingDetail: boolean;
  ownership: FileOwnershipStats | null;
  fileHistory: FileHistoryItem[];
  hasMoreHistory: boolean;
  loadingHistory: boolean;
  loadingMoreHistory: boolean;
  lineHistory: LineHistoryEntry[];
  lineHistoryRange: { start: number; end: number } | null;
  loadingLineHistory: boolean;
  lineHistoryError: string | null;
  error: string | null;
}

// ===== Settings Panel Protocol =====

export type SettingsWebviewMessage =
  | { type: 'ready' }
  | { type: 'setScope'; scope: SettingsScope }
  | {
      type: 'updateSetting';
      key: SettingKey;
      value: GitSlateSettings[SettingKey];
      scope: SettingsScope;
    }
  | { type: 'resetSetting'; key: SettingKey; scope: SettingsScope }
  | { type: 'resetAll'; scope: SettingsScope }
  | { type: 'importSettings' | 'exportSettings'; scope: SettingsScope }
  | { type: 'openGuide' }
  | { type: 'openNativeJson'; scope: SettingsScope }
  | { type: 'testGitPath'; path: string };

export type ExtToSettingsWebviewMessage =
  | { type: 'state'; state: SettingsPanelSnapshot }
  | { type: 'gitProbeResult'; ok: boolean; text: string }
  | { type: 'toast'; level: 'info' | 'error'; text: string };
