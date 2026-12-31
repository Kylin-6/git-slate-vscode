import { tr } from '../shared/i18n.js';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { manageSubmodules } from '../features/submodules.js';
import { listSubmodules } from '../git/submodules.js';
import { wrapCommitMessage } from '../shared/commitMessage.js';
import { promptShelf, shelfAction } from '../features/shelves.js';
import { savePatch } from '../features/patch.js';
import { listShelves, shelveHunk, shelvePaths } from '../git/shelf.js';
import { workingRange, treePatch } from '../git/patch.js';
import { readSetting } from '../configuration.js';
import { readHunks, resolveHunk, modifyHunk, listPatch } from '../git/sidebarHunks.js';
import { autoStashWarning } from '../features/recovery.js';
import { backupHead, currentBranchState, hasTrackedChanges } from '../git/rebase.js';
import { openReference } from '../features/links.js';
import type {
  CommitSidebarState,
  CommitWebviewMessage,
  ExtToCommitWebviewMessage,
  InspectSidebarState,
  RepoStatusSnapshot,
  SidebarTab,
} from '../shared/protocol.js';
import type { RepoStore } from '../state/store.js';
import type { ChangelistStateManager } from '../state/changelist.js';
import type { CombinedDiffManager } from './combinedDiffManager.js';
import type { BlameCache } from '../git/blame.js';
import { restoreFileToCommit } from '../git/inspect.js';
import { buildSnapshotUri } from '../features/fileSnapshotProvider.js';
import { pathsEqual } from '../git/pathUtils.js';
import { sanitizeSettingValue } from '../shared/settings.js';
import {
  addToGitignore,
  checkCommitHead,
  checkoutBranch,
  checkoutRef,
  cherryPickCommit,
  commitSelectedPaths,
  type PartialFile,
  commitStaged,
  createBranchAt,
  createTagAt,
  deleteBranch,
  discardPaths,
  fetchRepo,
  mergeBranch,
  publishBranch,
  pullRepo,
  pushRepo,
  rebaseOntoBranch,
  renameBranch,
  resetToCommit,
  revertCommit,
  stagePaths,
  stashApply,
  stashDrop,
  stashPop,
  stashPush,
  undoLastCommit,
  unstagePaths,
} from '../git/operations.js';
import { runConflictOperation } from '../git/conflict.js';
import { pruneWorktrees, removeWorktree } from '../git/worktree.js';
import { promptCreateWorktree } from '../features/worktreePicker.js';
import { TimelineController } from './timelineController.js';
import { InspectController } from './inspectController.js';
import { buildWebviewHtml } from './webviewHtml.js';

export class CommitViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  public static readonly viewId = 'gitslate.commitView';

  private view: vscode.WebviewView | undefined;
  private busy = false;
  private busyMessage: string | undefined;
  private pendingTab: SidebarTab | undefined;
  private readonly timeline: TimelineController;
  private readonly inspect: InspectController;
  private lastInspectState: InspectSidebarState | undefined;
  private readonly _onDidChangeActiveRepo = new vscode.EventEmitter<string | null>();
  readonly onDidChangeActiveRepo = this._onDidChangeActiveRepo.event;
  private readonly _onDidChangeResolved = new vscode.EventEmitter<boolean>();
  readonly onDidChangeResolved = this._onDidChangeResolved.event;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly store: RepoStore,
    private readonly changelist: ChangelistStateManager,
    private readonly diffManager: CombinedDiffManager,
    blameCache: BlameCache,
  ) {
    this.changelist.applyDefaultList(readSetting('commit.defaultList'));
    this.timeline = new TimelineController(
      () => this.pushState(),
      () =>
        sanitizeSettingValue(
          'timeline.defaultScope',
          vscode.workspace.getConfiguration('gitslate').get('timeline.defaultScope'),
        ),
    );
    this.inspect = new InspectController(this.store, blameCache, () => this.pushInspectChanges());
    this.disposables.push(
      this.timeline,
      this.inspect,
      this._onDidChangeActiveRepo,
      this._onDidChangeResolved,
      vscode.workspace.onDidChangeConfiguration((e) => {
        const cfg = vscode.workspace.getConfiguration('gitslate');
        let dirty = false;
        if (e.affectsConfiguration('gitslate.commitMode')) {
          this.changelist.setCommitMode(sanitizeSettingValue('commitMode', cfg.get('commitMode')));
          dirty = true;
        }
        if (e.affectsConfiguration('gitslate.sidebar.defaultViewMode')) {
          this.changelist.setViewMode(
            sanitizeSettingValue('sidebar.defaultViewMode', cfg.get('sidebar.defaultViewMode')),
          );
          dirty = true;
        }
        if (e.affectsConfiguration('gitslate.commit.defaultList')) {
          this.changelist.applyDefaultList(sanitizeSettingValue('commit.defaultList', cfg.get('commit.defaultList')));
        }
        if (
          e.affectsConfiguration('gitslate.autolinks') ||
          e.affectsConfiguration('gitslate.commit') ||
          e.affectsConfiguration('gitslate.sidebar')
        ) {
          dirty = true;
        }
        if (e.affectsConfiguration('gitslate.graph.pinnedBranches') ||
            e.affectsConfiguration('gitslate.performance.largeRepository') ||
            e.affectsConfiguration('gitslate.sidebar.showTimeline')) {
          void this.syncTimeline(true);
        }
        if (e.affectsConfiguration('gitslate.timeline.defaultScope')) {
          this.timeline.applyDefaultScope(
            sanitizeSettingValue('timeline.defaultScope', cfg.get('timeline.defaultScope')),
          );
          void this.syncTimeline(true);
          dirty = true;
        }
        if (e.affectsConfiguration('gitslate.graph.colorTheme')) {
          dirty = true;
        }
        if (dirty) {
          this.pushState();
        }
      }),
      this.store.onDidChangeRepos(() => {
        this.pushState();
        void this.syncTimeline(true);
      }),
      this.store.onDidUpdateSnapshot((snapshot) => {
        if (snapshot.repoId === this.getActiveRepoId()) {
          this.pushState();
          void this.syncTimeline(false);
        }
      }),
      this.store.onDidHeadChange((repoRoot) => {
        const activeId = this.getActiveRepoId();
        const activeRepo = activeId ? this.store.getRepo(activeId) : undefined;
        if (activeRepo && pathsEqual(activeRepo.root, repoRoot)) {
          void this.syncTimeline(true);
        }
      }),
    );
  }

  private async syncTimeline(force: boolean): Promise<void> {
    if (!this.view) return;
    const showTimeline = sanitizeSettingValue(
      'sidebar.showTimeline',
      vscode.workspace.getConfiguration('gitslate').get('sidebar.showTimeline'),
    );
    if (!showTimeline) return;
    const activeId = this.getActiveRepoId();
    const repo = activeId ? this.store.getRepo(activeId) : undefined;
    const snapshot = activeId ? (this.store.getSnapshot(activeId) ?? null) : null;
    if (repo && !snapshot) return;
    try {
      await this.timeline.maybeReload(repo?.root ?? null, snapshot, force);
    } catch (err) {
      this.postToast('error', err instanceof Error ? err.message : String(err));
    }
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview')],
    };
    webviewView.webview.html = buildWebviewHtml(
      webviewView,
      this.extensionUri,
      'commit',
      'GitSlate',
    );

    webviewView.webview.onDidReceiveMessage((msg: CommitWebviewMessage) => {
      void this.handleMessage(msg);
    });

    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        this.pushState();
        const activeId = this.getActiveRepoId();
        if (activeId) {
          this.store.scheduleRefresh(activeId, 80);
        }
      }
    });

    webviewView.onDidDispose(() => {
      if (this.view === webviewView) {
        this.view = undefined;
        this.lastInspectState = undefined;
        this.inspect.setActive(false);
        this._onDidChangeResolved.fire(false);
      }
    });

    this._onDidChangeResolved.fire(true);
    this.pushState();
    void this.syncTimeline(true);
  }

  setBadge(badge: vscode.ViewBadge | undefined): boolean {
    if (!this.view) {
      return false;
    }
    this.view.badge = badge;
    return true;
  }

  getActiveRepoId(): string | null {
    const repos = this.store.getRepos();
    if (repos.length === 0) {
      return null;
    }
    const saved = this.changelist.getActiveRepoId();
    if (saved && repos.some((r) => r.id === saved)) {
      return saved;
    }
    const first = repos[0].id;
    this.changelist.setActiveRepoId(first);
    return first;
  }

  private buildState(): CommitSidebarState {
    const repos = this.store.getRepos();
    const activeRepoId = this.getActiveRepoId();
    const snapshot = activeRepoId ? (this.store.getSnapshot(activeRepoId) ?? null) : null;

    let selectedPaths: string[] = [];
    let draftMessage = '';
    let amend = false;

    if (activeRepoId && snapshot) {
      const trackedPaths = snapshot.changes.map((c) => c.path);
      const allPaths = [...trackedPaths, ...snapshot.untracked.map((u) => u.path)];
      selectedPaths = this.changelist.reconcileSelection(activeRepoId, trackedPaths, allPaths);
      draftMessage = this.changelist.getDraftMessage(activeRepoId);
      amend = this.changelist.getAmend(activeRepoId);
    }

    const config = vscode.workspace.getConfiguration('gitslate');
    return {
      repos,
      activeRepoId,
      autolinks: readSetting('autolinks', config),
      hunkPreviewLines: readSetting('sidebar.hunkPreviewLines', config),
      commitTemplate: readSetting('commit.template', config),
      wrapColumn: readSetting('commit.wrapColumn', config),
      snapshot,
      commitMode: this.changelist.getCommitMode(),
      viewMode: this.changelist.getViewMode(),
      selectedPaths,
      splitFiles: activeRepoId ? this.changelist.getSplitFiles(activeRepoId) : [],
      lists: activeRepoId ? this.changelist.getLists(activeRepoId) : [],
      activeListId: activeRepoId ? this.changelist.getActiveListId(activeRepoId) : 'default',
      draftMessage,
      amend,
      busy: this.busy,
      busyMessage: this.busyMessage,
      timeline: this.timeline.getState(),
      inspect: this.inspect.getState(),
      sidebarVisibility: {
        sectionOrder: readSetting('sidebar.sectionOrder', config),
        collapsedSections: readSetting('sidebar.collapsedSections', config),
        submodules: readSetting('sidebar.showSubmodules', config),
        shelves: readSetting('sidebar.showShelves', config),
        worktrees: readSetting('sidebar.showWorktrees', config),
        stashes: readSetting('sidebar.showStashes', config),
        branches: readSetting('sidebar.showBranches', config),
        timeline: readSetting('sidebar.showTimeline', config),
        inspectTab: readSetting('sidebar.showInspectTab', config),
      },
      branchColorTheme: readSetting('graph.colorTheme', config),
    };
  }

  async showSelectionHistory(): Promise<void> {
    await this.inspect.loadLineHistory();
  }

  async revealInspectTab(): Promise<void> {
    this.inspect.inspectActiveEditor();
    if (this.view) {
      this.view.show?.(true);
      void this.view.webview.postMessage({
        type: 'switchTab',
        tab: 'inspect',
      } satisfies ExtToCommitWebviewMessage);
      this.pushState();
    } else {
      this.pendingTab = 'inspect';
      await vscode.commands.executeCommand('gitslate.commitView.focus');
    }
  }

  pushState(): void {
    if (!this.view) {
      return;
    }
    const msg: ExtToCommitWebviewMessage = { type: 'state', state: this.buildState() };
    this.lastInspectState = msg.state.inspect;
    void this.view.webview.postMessage(msg);
  }

  private pushInspectChanges(): void {
    const previous = this.lastInspectState;
    if (!this.view?.visible || !previous) return;

    // InspectController replaces arrays and objects when they change. Keep unchanged
    // history and repository data out of cursor-move messages.
    const next = this.inspect.getState();
    const changed = Object.entries(next).filter(
      ([key, value]) => value !== previous[key as keyof InspectSidebarState],
    );
    if (!changed.length) return;
    this.lastInspectState = next;
    void this.view.webview.postMessage({
      type: 'inspectPatch',
      changes: Object.fromEntries(changed),
    } satisfies ExtToCommitWebviewMessage);
  }

  private postToast(level: 'info' | 'error', text: string): void {
    if (!this.view) {
      return;
    }
    void this.view.webview.postMessage({ type: 'toast', level, text } satisfies ExtToCommitWebviewMessage);
  }

  private async runBusy<T>(message: string, fn: () => Promise<T>): Promise<T | undefined> {
    if (this.busy) return;
    this.busy = true;
    this.busyMessage = message;
    this.pushState();
    try {
      return await fn();
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      this.postToast('error', text);
      void vscode.window.showErrorMessage(`GitSlate: ${text}`);
      return undefined;
    } finally {
      this.busy = false;
      this.busyMessage = undefined;
      this.pushState();
    }
  }

  private async resolveListPaths(snapshot: RepoStatusSnapshot, id: string, paths: string[]) {
    const files = new Map([...snapshot.changes, ...snapshot.untracked].map((f) => [f.path, f]));
    const matched = this.changelist.pathsInList(snapshot.repoId, paths, id);
    if (matched.length !== paths.length) throw new Error(tr('文件所属列表已改变，请重试'));
    const splits = new Map(this.changelist.getSplitFiles(snapshot.repoId).map((s) => [s.path, s]));
    const partial: PartialFile[] = [];
    const whole: string[] = [];
    for (const p of matched) {
      const file = files.get(p);
      if (!file || file.conflicted) throw new Error(tr('文件状态已改变或存在冲突：{0}', p));
      const split = splits.get(p);
      if (split) {
        if (file.staged) throw new Error(tr('{0} 已暂存，请先取消暂存再按代码块操作', p));
        partial.push({ path: p, patch: await listPatch(snapshot.repoRoot, p, split.hunks, id) });
        continue;
      }
      if (file.origPath && file.status === 'R') {
        if (files.has(file.origPath)) throw new Error(tr('重命名的源路径又有变更，请先处理：{0}', file.origPath));
        whole.push(file.origPath);
      }
      whole.push(p);
    }
    return { paths: whole, partial };
  }

  private async pushShelves(repoId: string, root: string, reveal = false): Promise<void> {
    const shelves = await listShelves(root);
    void this.view?.webview.postMessage({ type: 'shelves', repoId, shelves, reveal } satisfies ExtToCommitWebviewMessage);
  }

  private async handleHunk(
    msg: Extract<CommitWebviewMessage, { type: 'readHunks' | 'hunk' }>, snapshot: RepoStatusSnapshot,
  ): Promise<void> {
    const { repoId, path, staged } = msg;
    const root = snapshot.repoRoot;
    const file = snapshot.changes.find((c) => c.path === path);
    if (msg.type === 'readHunks') {
      try {
        const sides = [false, true].filter((side) => (staged === undefined || side === staged) &&
          (side ? file?.staged : file?.unstaged));
        const limit = readSetting('sidebar.hunkPreviewLines');
        const result = await Promise.all(sides.map((s) => readHunks(root, path, s, limit)));
        const hunks = result.flat().map((h) => h.preview);
        void this.view?.webview.postMessage({ type: 'hunks', request: msg.request, hunks } satisfies ExtToCommitWebviewMessage);
      } catch (error) {
        void this.view?.webview.postMessage({
          type: 'hunks', request: msg.request, hunks: [], error: String(error),
        } satisfies ExtToCommitWebviewMessage);
      }
      return;
    }
    if (!file || file.conflicted || this.busy || (msg.staged && !['unstage', 'export'].includes(msg.action))) return;
    const { action } = msg;
    const name = action === 'shelve' ? await promptShelf(1, tr('代码块')) : undefined;
    if (action === 'shelve' && !name) return;
    if (action === 'discard' && !await vscode.window.showWarningMessage(
      tr('丢弃 {0} 中的这个代码块？', path), { modal: true }, tr('丢弃代码块'),
    )) return;
    await this.runBusy(tr('正在处理代码块...'), async () => {
      const patch = await resolveHunk(root, path, msg.staged, msg.id);
      if (action === 'export') return savePatch(root, patch, 'hunk');
      if (action === 'shelve' && name) {
        await shelveHunk(root, name, patch);
        await this.pushShelves(repoId, root, true);
      } else if (action !== 'shelve') {
        await modifyHunk(root, patch, action);
      }
      await this.store.refreshRepo(repoId);
    });
  }

  private async changeList(
    msg: Extract<CommitWebviewMessage, { type: 'changeList' }>,
    snapshot: RepoStatusSnapshot,
  ): Promise<void> {
    const { repoId, action } = msg;
    let id = msg.listId;
    const lists = this.changelist.getLists(repoId);
    const current = lists.find((l) => l.id === id);
    if (id && id !== 'default' && !current) return;
    if (action === 'activate' && id) {
      this.changelist.activateList(repoId, id);
    } else if (action === 'remove' && current) {
      const answer = await vscode.window.showWarningMessage(
        tr('删除列表“{0}”？文件将移回默认列表，此列表的提交草稿将丢弃。', current.name),
        { modal: true }, tr('删除列表'),
      );
      if (answer === tr('删除列表')) this.changelist.removeList(repoId, current.id);
    } else if (action === 'shelve' || action === 'export') {
      const files = [...snapshot.changes, ...snapshot.untracked];
      const selected = msg.paths ?? this.changelist.pathsInList(repoId, files.map((f) => f.path), id ?? 'default');
      const name = action === 'shelve' ? await promptShelf(selected.length, tr('文件')) : undefined;
      if (action === 'shelve' && !name) return;
      await this.runBusy(tr('正在准备补丁...'), async () => {
        const latest = this.store.getSnapshot(repoId);
        if (!latest || latest.headOid !== snapshot.headOid) throw new Error(tr('仓库已切换，请重试'));
        const { paths, partial } = await this.resolveListPaths(latest, id ?? 'default', selected);
        const root = latest.repoRoot;
        if (name) {
          try {
            await shelvePaths(root, name, paths, partial);
            if (partial.length) this.changelist.consumeHunks(repoId, selected, id ?? 'default');
          } finally {
            await this.store.refreshRepo(repoId);
            await this.pushShelves(repoId, root, true);
          }
        } else {
          await savePatch(root, await treePatch(root, await workingRange(root, paths, partial)));
        }
      });
      return;
    } else if (action === 'stash' && id) {
      const name = current?.name ?? tr('默认列表');
      const paths = this.changelist.pathsInList(repoId,
        [...snapshot.changes, ...snapshot.untracked].map((f) => f.path), id);
      if (!paths.length) return;
      const answer = await vscode.window.showInputBox({
        title: tr('贮藏“{0}”中的全部 {1} 个文件（包含未跟踪文件）', name, paths.length),
        value: name,
      });
      if (answer === undefined) return;
      const listId = id;
      await this.runBusy(tr('正在贮藏列表...'), async () => {
        const latest = this.store.getSnapshot(repoId);
        if (!latest || latest.headOid !== snapshot.headOid) throw new Error(tr('仓库已切换，请重试'));
        const selection = await this.resolveListPaths(latest, listId, paths);
        await stashPush(snapshot.repoRoot, { message: answer, includeUntracked: true, ...selection });
        if (selection.partial.length) this.changelist.consumeHunks(repoId, paths, listId);
        await this.store.refreshRepo(repoId);
        this.postToast('info', tr('已贮藏 {0} 个文件', paths.length));
      });
      return;
    } else {
      if (action === 'move' && !id) {
        const pick = await vscode.window.showQuickPick([
          { label: tr('$(add) 新建变更列表…'), id: '' },
          { label: tr('默认列表'), id: 'default' },
          ...lists.map((l) => ({ label: l.name, id: l.id })),
        ], { title: tr('将 {0} 个文件移至…', msg.paths?.length ?? 0) });
        if (!pick) return;
        id = pick.id;
      }
      if (action === 'create' || (action === 'rename' && current) || (action === 'move' && !id)) {
        const renameId = action === 'rename' ? current?.id : undefined;
        const name = await vscode.window.showInputBox({
          title: renameId ? tr('重命名变更列表') : tr('新建变更列表'),
          value: renameId ? current?.name : undefined,
          validateInput: (s) => this.changelist.validateName(repoId, s, renameId),
        });
        if (!name) return;
        id = this.changelist.saveList(repoId, name, renameId);
      }
      if (action === 'move' && msg.paths && id) {
        const valid = new Set([...snapshot.changes, ...snapshot.untracked].map((f) => f.path));
        this.changelist.movePaths(repoId, msg.paths.filter((p) => valid.has(p)), id);
      }
    }
    this.pushState();
  }

  private async handleMessage(msg: CommitWebviewMessage): Promise<void> {
    const activeRepoId = this.getActiveRepoId();
    const repo = activeRepoId ? this.store.getRepo(activeRepoId) : undefined;
    const snapshot = activeRepoId ? this.store.getSnapshot(activeRepoId) : undefined;

    switch (msg.type) {
      case 'openReference': {
        const root = this.inspect.getActiveFile()?.repoRoot;
        if (root) await openReference(root, msg.reference);
        return;
      }

      case 'ready':
        this.pushState();
        if (this.pendingTab && this.view) {
          const tab = this.pendingTab;
          this.pendingTab = undefined;
          void this.view.webview.postMessage({
            type: 'switchTab',
            tab,
          } satisfies ExtToCommitWebviewMessage);
        }
        void this.syncTimeline(false);
        return;

      case 'inspectSetActive':
        this.inspect.setActive(msg.active);
        return;

      case 'inspectTogglePin':
        this.inspect.togglePin();
        return;

      case 'inspectRefresh':
        await this.inspect.refresh();
        return;

      case 'inspectLoadMoreHistory':
        await this.inspect.loadMoreHistory();
        return;

      case 'inspectSelectCommit':
        await this.inspect.selectCommit(msg.hash);
        return;

      case 'inspectLoadLineHistory':
        await this.inspect.loadLineHistory(msg.startLine, msg.endLine);
        return;

      case 'inspectOpenCommitDiff': {
        const inspectFile = this.inspect.getActiveFile();
        const targetRepoRoot = inspectFile?.repoRoot ?? repo?.root;
        if (targetRepoRoot) {
          await this.diffManager.openCommitDiff(targetRepoRoot, msg.hash, msg.focusPath);
        }
        return;
      }

      case 'inspectCompareCommits': {
        const inspectFile = this.inspect.getActiveFile();
        const targetRepoRoot = inspectFile?.repoRoot ?? repo?.root;
        if (targetRepoRoot) {
          await this.diffManager.openRangeDiff(
            targetRepoRoot,
            msg.fromHash,
            msg.toHash,
            msg.focusPath,
          );
        }
        return;
      }

      case 'inspectCompareWithWorking': {
        const inspectFile = this.inspect.getActiveFile();
        const targetRepoRoot = inspectFile?.repoRoot ?? repo?.root;
        if (targetRepoRoot) {
          await this.diffManager.openRangeDiff(
            targetRepoRoot,
            msg.hash,
            undefined,
            msg.focusPath,
          );
        }
        return;
      }

      case 'inspectOpenSnapshot': {
        const inspectFile = this.inspect.getActiveFile();
        const targetRepoRoot = inspectFile?.repoRoot ?? repo?.root;
        if (!targetRepoRoot) return;
        const uri = buildSnapshotUri(targetRepoRoot, msg.hash, msg.pathAtCommit);
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc, { preview: true });
        return;
      }

      case 'inspectRestoreFile': {
        const inspectFile = this.inspect.getActiveFile();
        const targetRepoRoot = inspectFile?.repoRoot ?? repo?.root;
        if (!targetRepoRoot) return;
        const shortHash = msg.hash.slice(0, 7);
        const confirm = await vscode.window.showWarningMessage(
          tr('确定将 {0} 恢复到提交 {1} 的内容吗？当前工作区中该文件的未提交更改将被覆盖。', msg.currentRelPath, shortHash),
          { modal: true },
          tr('恢复到此版本'),
        );
        if (confirm !== tr('恢复到此版本')) return;
        await this.runBusy(tr('正在恢复到 {0}...', shortHash), async () => {
          await restoreFileToCommit(targetRepoRoot, msg.hash, msg.pathAtCommit, msg.currentRelPath);
          const targetRepo = this.store.findRepoForPath(targetRepoRoot);
          if (targetRepo) {
            await this.store.refreshRepo(targetRepo.id);
          }
          await this.inspect.refresh();
          this.postToast('info', tr('已将 {0} 恢复到 {1}', path.basename(msg.currentRelPath), shortHash));
        });
        return;
      }

      case 'inspectOpenInGitLog': {
        const inspectFile = this.inspect.getActiveFile();
        const targetRepoRoot = inspectFile?.repoRoot ?? repo?.root;
        if (targetRepoRoot) {
          await vscode.commands.executeCommand('gitslate.openGitLog', {
            repoRoot: targetRepoRoot,
            hash: msg.hash,
            pathFilter: msg.pathFilter,
          });
        }
        return;
      }

      case 'inspectOpenFile': {
        const inspectFile = this.inspect.getActiveFile();
        const targetRepoRoot = inspectFile?.repoRoot ?? repo?.root;
        if (!targetRepoRoot) return;
        const fullPath = path.join(targetRepoRoot, msg.path);
        const exists = await fs
          .access(fullPath)
          .then(() => true)
          .catch(() => false);
        if (!exists) {
          this.postToast('info', tr('当前工作区中不存在 {0}', msg.path));
          return;
        }
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fullPath));
        await vscode.window.showTextDocument(doc, { preview: false });
        return;
      }

      case 'refresh':
        await this.runBusy(tr('正在刷新...'), async () => {
          if (activeRepoId) {
            await this.store.refreshRepo(activeRepoId);
          } else {
            await this.store.discover();
            await this.store.refreshAll();
          }
          await this.syncTimeline(true);
        });
        return;

      case 'selectRepo':
        this.changelist.setActiveRepoId(msg.repoId);
        this.timeline.resetForRepoSwitch();
        this._onDidChangeActiveRepo.fire(msg.repoId);
        this.pushState();
        await this.store.refreshRepo(msg.repoId);
        return;

      case 'setCommitMode':
        this.changelist.setCommitMode(msg.mode);
        this.pushState();
        return;

      case 'setViewMode':
        this.changelist.setViewMode(msg.mode);
        this.pushState();
        return;

      case 'importPatch':
        await vscode.commands.executeCommand('gitslate.importPatch');
        return;

      case 'moveHunk': {
        if (!repo || msg.repoId !== activeRepoId || !snapshot || this.busy) return;
        const file = snapshot.changes.find((f) => f.path === msg.path);
        if (!file || file.staged || file.conflicted) {
          this.postToast('error', tr('请先取消该文件的暂存或解决冲突'));
          return;
        }
        const target = await vscode.window.showQuickPick([
          { label: tr('$(add) 新建变更列表…'), id: '' },
          { label: tr('默认列表'), id: 'default' },
          ...this.changelist.getLists(repo.id).map((l) => ({ label: l.name, id: l.id })),
        ].filter((l) => l.id !== msg.listId), { title: tr('将这个代码块移至…') });
        if (!target) return;
        const name = target.id ? undefined : await vscode.window.showInputBox({
          title: tr('新建变更列表'), validateInput: (s) => this.changelist.validateName(repo.id, s),
        });
        if (!target.id && !name) return;
        await this.runBusy(tr('正在分配代码块...'), async () => {
          const all = await readHunks(repo.root, msg.path, false);
          const moved = all.find((h) => h.preview.id === msg.id);
          if (!moved) throw new Error(tr('代码块已改变，请重新展开'));
          this.changelist.moveHunk(repo.id, msg.path, all.map((h) => h.preview.key),
            moved.preview.key, msg.listId, target.id || { name: name! });
        });
        return;
      }

      case 'readHunks':
      case 'hunk':
        if (activeRepoId === msg.repoId && snapshot) await this.handleHunk(msg, snapshot);
        return;

      case 'submodules': {
        if (!repo || activeRepoId !== msg.repoId) return;
        const load = async () => {
          try {
            const modules = await listSubmodules(repo.root);
            void this.view?.webview.postMessage({ type: 'submodules', repoId: repo.id, modules } satisfies ExtToCommitWebviewMessage);
          } catch (error) {
            void this.view?.webview.postMessage({
              type: 'submodules', repoId: repo.id, modules: [], error: String(error),
            } satisfies ExtToCommitWebviewMessage);
          }
        };
        if (msg.action === 'list') return load();
        if (!this.busy) await this.runBusy(tr('正在处理子模块...'), async () => {
          try {
            await manageSubmodules(repo.root, msg.path, msg.action === 'add');
          } finally {
            await this.store.refreshRepo(repo.id);
            await load();
          }
        });
        return;
      }

      case 'readShelves':
        if (repo && msg.repoId === activeRepoId) {
          await this.pushShelves(repo.id, repo.root).catch((err) => this.postToast('error', String(err)));
        }
        return;

      case 'shelf':
        if (!repo || activeRepoId !== msg.repoId || this.busy) return;
        await this.runBusy(tr('正在处理搁置记录...'), async () => {
          if (await shelfAction(repo.root, msg, this.diffManager)) {
            await this.pushShelves(repo.id, repo.root);
            if (msg.action === 'restore') await this.store.refreshRepo(repo.id);
          }
        });
        return;

      case 'changeList':
        if (activeRepoId === msg.repoId && snapshot && !this.busy) {
          try {
            await this.changeList(msg, snapshot);
          } catch (error) {
            this.postToast('error', error instanceof Error ? error.message : String(error));
          }
        }
        return;

      case 'toggleSelect':
        if (activeRepoId === msg.repoId) {
          if (msg.listId !== this.changelist.getActiveListId(activeRepoId)) {
            this.changelist.activateList(activeRepoId, msg.listId);
          }
          this.changelist.togglePaths(activeRepoId, msg.paths, msg.selected);
          this.pushState();
        }
        return;

      case 'setSelectedPaths':
        if (activeRepoId) {
          this.changelist.setSelectedPaths(activeRepoId, msg.paths);
          this.pushState();
        }
        return;

      case 'updateDraft':
        if (this.store.getRepo(msg.repoId)) {
          this.changelist.setDraftMessage(msg.repoId, msg.message, msg.listId);
        }
        return;

      case 'setAmend':
        if (activeRepoId === msg.repoId && msg.listId === this.changelist.getActiveListId(activeRepoId)) {
          this.changelist.setAmend(activeRepoId, msg.amend);
          if (msg.amend && !this.changelist.getDraftMessage(activeRepoId) && snapshot?.lastCommit) {
            this.changelist.setDraftMessage(activeRepoId, snapshot.lastCommit.subject);
          }
          this.pushState();
        }
        return;

      case 'openGitLog':
        await vscode.commands.executeCommand('gitslate.openGitLog', {
          repoRoot: repo?.root,
          pathFilter: msg.pathFilter,
          branchFilter: msg.branchFilter,
        });
        return;

      case 'cleanupBranches':
        await vscode.commands.executeCommand('gitslate.cleanupBranches');
        return;

      case 'switchBranchQuickPick':
        await vscode.commands.executeCommand('gitslate.switchBranch');
        return;

      case 'openFileHistory':
        if (repo) {
          await vscode.commands.executeCommand('gitslate.openGitLog', {
            repoRoot: repo.root,
            pathFilter: msg.path,
          });
        }
        return;

      case 'openGuide':
        await vscode.commands.executeCommand('gitslate.openGuide', 'getting-started');
        return;

      case 'openSettings':
        await vscode.commands.executeCommand('gitslate.openSettings');
        return;

      case 'copyText':
        await vscode.env.clipboard.writeText(msg.text);
        this.postToast('info', tr('已复制到剪贴板'));
        return;
    }

    if (!repo || !activeRepoId) {
      return;
    }

    switch (msg.type) {
      case 'commit': {
        if (this.busy || msg.repoId !== activeRepoId || !snapshot ||
          msg.mode !== this.changelist.getCommitMode() || msg.listId !== this.changelist.getActiveListId(activeRepoId)) {
          this.postToast('error', tr('当前仓库或列表已改变，请核对提交范围'));
          return;
        }
        await this.runBusy(msg.push ? tr('正在提交并推送...') : tr('正在提交...'), async () => {
          const mode = this.changelist.getCommitMode();
          const width = sanitizeSettingValue('commit.wrapColumn', vscode.workspace.getConfiguration('gitslate').get('commit.wrapColumn'));
          const message = wrapCommitMessage(msg.message, width);
          const expected = { headOid: msg.headOid, branch: msg.branch };
          const options = { message, amend: msg.amend, expected };
          try {
            const selection = mode === 'changelist'
              ? await this.resolveListPaths(snapshot, msg.listId, msg.paths) : undefined;
            const headOid = selection
              ? await commitSelectedPaths(repo.root, { ...options, ...selection })
              : await commitStaged(repo.root, options);
            if (selection?.partial.length) this.changelist.consumeHunks(activeRepoId, msg.paths, msg.listId);
            if (this.changelist.getDraftMessage(activeRepoId, msg.listId) === msg.message) {
              this.changelist.setDraftMessage(activeRepoId, '', msg.listId);
            }
            this.changelist.setAmend(activeRepoId, false, msg.listId);

            if (msg.push) {
              try {
                await checkCommitHead(repo.root, { headOid, branch: msg.branch });
                if (!snapshot.upstream && msg.branch) await publishBranch(repo.root, msg.branch);
                else await pushRepo(repo.root);
              } catch (error) {
                throw new Error(tr('本地已提交 {0}，推送未完成。{1}', headOid.slice(0, 7), String(error)));
              }
            }
          } finally {
            await this.store.refreshRepo(activeRepoId);
          }
          this.postToast('info', msg.push ? tr('已提交并推送') : tr('提交成功'));
        });
        break;
      }

      case 'undoLastCommit': {
        await this.runBusy(tr('正在撤销上次提交...'), async () => {
          const prevSubject = snapshot?.lastCommit?.subject ?? '';
          await undoLastCommit(repo.root);
          if (prevSubject && !this.changelist.getDraftMessage(activeRepoId)) {
            this.changelist.setDraftMessage(activeRepoId, prevSubject);
          }
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('已撤销上次提交，改动已保留在工作区'));
        });
        break;
      }

      case 'syncAction': {
        const labels = {
          publish: tr('正在发布分支...'),
          push: tr('正在推送...'),
          pull: tr('正在拉取...'),
          fetch: tr('正在抓取远程更新...'),
        };
        await this.runBusy(labels[msg.action], async () => {
          if (msg.action === 'publish' && snapshot) {
            await publishBranch(repo.root, snapshot.branch);
          } else if (msg.action === 'push') {
            await pushRepo(repo.root);
          } else if (msg.action === 'pull') {
            const strategy = sanitizeSettingValue(
              'sync.pullStrategy',
              vscode.workspace.getConfiguration('gitslate').get('sync.pullStrategy'),
            );
            await pullRepo(repo.root, strategy);
          } else {
            await fetchRepo(repo.root);
          }
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('同步完成'));
        });
        break;
      }

      case 'stagePaths':
        await this.runBusy(tr('正在暂存...'), async () => {
          await stagePaths(repo.root, msg.paths);
          await this.store.refreshRepo(activeRepoId);
        });
        break;

      case 'unstagePaths':
        await this.runBusy(tr('正在取消暂存...'), async () => {
          await unstagePaths(repo.root, msg.paths);
          await this.store.refreshRepo(activeRepoId);
        });
        break;

      case 'discardPaths': {
        const confirm = await vscode.window.showWarningMessage(
          tr('确定要丢弃 {0} 个文件的更改吗？此操作不可撤销。', msg.paths.length),
          { modal: true },
          tr('丢弃更改'),
        );
        if (confirm !== tr('丢弃更改')) return;
        await this.runBusy(tr('正在丢弃更改...'), async () => {
          await discardPaths(repo.root, msg.paths, Boolean(msg.untracked));
          await this.store.refreshRepo(activeRepoId);
        });
        break;
      }

      case 'addToGitignore':
        await this.runBusy(tr('正在更新 .gitignore...'), async () => {
          await addToGitignore(repo.root, msg.path);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('已将 {0} 加入 .gitignore', msg.path));
        });
        break;

      case 'openFile': {
        const fullPath = path.join(repo.root, msg.path);
        const exists = await fs
          .access(fullPath)
          .then(() => true)
          .catch(() => false);
        if (!exists) {
          this.postToast('info', tr('当前工作区中不存在 {0}（该文件已被删除或移动）', msg.path));
          break;
        }
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fullPath));
        await vscode.window.showTextDocument(doc, { preview: false });
        break;
      }

      case 'openCombinedDiff':
        await this.diffManager.openWorkingDiff(repo.root, {
          focusPath: msg.focusPath,
          stagedOnly: msg.stagedOnly,
        });
        break;

      case 'openCommitDiff':
        await this.diffManager.openCommitDiff(repo.root, msg.hash);
        break;

      case 'openWorktree':
        await vscode.commands.executeCommand(
          'vscode.openFolder',
          vscode.Uri.file(msg.worktreePath),
          { forceNewWindow: msg.newWindow },
        );
        break;

      case 'openMergeEditor': {
        const fullUri = vscode.Uri.file(path.join(repo.root, msg.path));
        try {
          await vscode.commands.executeCommand('git.openMergeEditor', fullUri);
        } catch {
          const doc = await vscode.workspace.openTextDocument(fullUri);
          await vscode.window.showTextDocument(doc, { preview: false });
        }
        break;
      }

      case 'conflictAction': {
        const actionLabel =
          msg.action === 'continue' ? tr('继续') : msg.action === 'skip' ? tr('跳过') : tr('中止');
        if (msg.action === 'abort') {
          const confirm = await vscode.window.showWarningMessage(
            tr('确定要中止当前 {0} 操作吗？未保存的合并进度将丢失。', msg.opType),
            { modal: true },
            tr('确认中止'),
          );
          if (confirm !== tr('确认中止')) return;
        }
        await this.runBusy(tr('正在{0}...', actionLabel), async () => {
          try {
            await runConflictOperation(repo.root, msg.opType, msg.action);
          } finally {
            await this.store.refreshRepo(activeRepoId);
          }
          this.postToast('info', tr('已{0} {1}', actionLabel, msg.opType));
        });
        break;
      }

      case 'stashCreate': {
        const stashMsg = await vscode.window.showInputBox({
          prompt: tr('输入贮藏说明（可选）'),
          placeHolder: tr('例如 WIP: 调试电机电流环'),
        });
        if (stashMsg === undefined) return;
        await this.runBusy(tr('正在创建贮藏...'), async () => {
          await stashPush(repo.root, { message: stashMsg, includeUntracked: true });
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('已贮藏当前工作区更改'));
        });
        break;
      }

      case 'stashApply':
        await this.runBusy(tr('正在应用贮藏...'), async () => {
          await stashApply(repo.root, msg.ref);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('已应用 {0}', msg.ref));
        });
        break;

      case 'stashPop':
        await this.runBusy(tr('正在弹出贮藏...'), async () => {
          await stashPop(repo.root, msg.ref);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('已弹出 {0}', msg.ref));
        });
        break;

      case 'stashDrop': {
        const confirm = await vscode.window.showWarningMessage(
          tr('确定要删除贮藏 {0} 吗？此操作不可撤销。', msg.ref),
          { modal: true },
          tr('删除贮藏'),
        );
        if (confirm !== tr('删除贮藏')) return;
        await this.runBusy(tr('正在删除贮藏...'), async () => {
          await stashDrop(repo.root, msg.ref);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('已删除 {0}', msg.ref));
        });
        break;
      }

      case 'createWorktree': {
        await promptCreateWorktree(this.store, activeRepoId);
        break;
      }

      case 'removeWorktree': {
        const confirm = await vscode.window.showWarningMessage(
          tr('确定要移除工作树 {0} 吗？', msg.worktreePath),
          { modal: true },
          tr('移除'),
          tr('强制移除'),
        );
        if (!confirm) return;
        await this.runBusy(tr('正在移除工作树...'), async () => {
          await removeWorktree(repo.root, msg.worktreePath, confirm === tr('强制移除'));
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('工作树已移除'));
        });
        break;
      }

      case 'pruneWorktrees':
        await this.runBusy(tr('正在清理失效工作树...'), async () => {
          await pruneWorktrees(repo.root);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('已清理工作树'));
        });
        break;

      case 'branchCheckout':
        await this.runBusy(tr('正在切换分支...'), async () => {
          const checkedOut = await checkoutBranch(repo.root, msg.name, Boolean(msg.isRemote));
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('已切换到分支 {0}', checkedOut));
        });
        break;

      case 'branchCreate': {
        const fromRef = msg.fromRef ?? 'HEAD';
        const name = await vscode.window.showInputBox({
          prompt: tr('从 {0} 创建新分支', fromRef),
          placeHolder: tr('例如 feat/my-feature'),
        });
        if (!name?.trim()) return;
        const cleanName = name.trim();
        await this.runBusy(tr('正在创建分支...'), async () => {
          await createBranchAt(repo.root, cleanName, fromRef, true);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('已创建并切换到分支 {0}', cleanName));
        });
        break;
      }

      case 'branchDelete': {
        const choice = await vscode.window.showWarningMessage(
          tr('确定要删除本地分支 "{0}" 吗？', msg.name),
          { modal: true },
          tr('删除'),
          tr('强制删除 (-D)'),
        );
        if (!choice) return;
        await this.runBusy(tr('正在删除分支...'), async () => {
          await deleteBranch(repo.root, msg.name, choice === tr('强制删除 (-D)'));
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('已删除分支 {0}', msg.name));
        });
        break;
      }

      case 'branchRename': {
        const nextName = await vscode.window.showInputBox({
          prompt: tr('重命名分支 "{0}"', msg.name),
          value: msg.name,
        });
        const trimmed = nextName?.trim();
        if (!trimmed || trimmed === msg.name) return;
        await this.runBusy(tr('正在重命名分支...'), async () => {
          await renameBranch(repo.root, msg.name, trimmed);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', tr('分支已重命名为 {0}', trimmed));
        });
        break;
      }

      case 'branchMerge':
        await this.runBusy(tr('正在合并分支...'), async () => {
          try {
            await mergeBranch(repo.root, msg.name);
            this.postToast('info', tr('已将 {0} 合并到当前分支', msg.name));
          } finally {
            await this.store.refreshRepo(activeRepoId);
          }
        });
        break;

      case 'branchRebase': {
        await this.runBusy(tr('正在变基...'), async () => {
          const state = await currentBranchState(repo.root);
          const dirty = await hasTrackedChanges(repo.root);
          const confirm = await vscode.window.showWarningMessage(
            tr('将 {0} 变基到 "{1}" 吗？', state.branch, msg.name),
            { modal: true, detail: dirty ? autoStashWarning() : tr('执行前会保存恢复点。') },
            dirty ? tr('自动贮藏并变基') : tr('确认变基'),
          );
          if (!confirm) return;
          const fresh = await currentBranchState(repo.root);
          if (state.head !== fresh.head || state.branch !== fresh.branch) throw new Error(tr('当前分支已变化'));
          await backupHead(repo.root, state.head);
          try {
            await rebaseOntoBranch(repo.root, msg.name, dirty);
            this.postToast('info', tr('已变基到 {0}', msg.name));
          } finally {
            await this.store.refreshRepo(activeRepoId);
          }
        });
        break;
      }

      case 'timelineSelectBranch':
        if (snapshot) {
          await this.timeline.selectBranchScope(repo.root, snapshot);
        }
        break;

      case 'timelineToggleAll':
        await this.timeline.toggleAllBranches(repo.root, snapshot ?? null);
        break;

      case 'timelineRefresh':
        await this.runBusy(tr('正在刷新时间线...'), async () => {
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
        });
        break;

      case 'timelineLoadMore':
        try {
          await this.timeline.loadMore(repo.root, snapshot ?? null);
        } catch (err) {
          this.postToast('error', err instanceof Error ? err.message : String(err));
        }
        break;

      case 'timelineOpenCommitDiff':
        await this.diffManager.openCommitDiff(repo.root, msg.hash);
        break;

      case 'timelineOpenRangeDiff':
        await this.diffManager.openRangeDiff(repo.root, msg.fromHash, msg.toHash);
        break;

      case 'timelineOpenInGitLog':
        await vscode.commands.executeCommand('gitslate.openGitLog', {
          repoRoot: repo.root,
          hash: msg.hash,
        });
        break;

      case 'timelineCheckout':
        await this.runBusy(tr('正在检出...'), async () => {
          await checkoutRef(repo.root, msg.ref);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', tr('已检出 {0}', msg.ref.slice(0, 12)));
        });
        break;

      case 'timelineCreateBranch': {
        const name = await vscode.window.showInputBox({
          prompt: tr('从 {0} 新建分支', msg.hash.slice(0, 7)),
          placeHolder: tr('例如 feat/my-feature'),
          validateInput: (v) => (!v.trim() ? tr('分支名不能为空') : undefined),
        });
        if (!name?.trim()) return;
        await this.runBusy(tr('正在创建分支...'), async () => {
          await createBranchAt(repo.root, name.trim(), msg.hash);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', tr('已创建并切换到分支 {0}', name.trim()));
        });
        break;
      }

      case 'timelineCherryPick':
        await this.runBusy(tr('正在 Cherry-pick...'), async () => {
          await cherryPickCommit(repo.root, msg.hash);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', tr('已 Cherry-pick {0}', msg.hash.slice(0, 7)));
        });
        break;

      case 'timelineRevert':
        await this.runBusy(tr('正在 Revert...'), async () => {
          await revertCommit(repo.root, msg.hash);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', tr('已 Revert {0}', msg.hash.slice(0, 7)));
        });
        break;

      case 'timelineReset': {
        if (msg.mode === 'hard') {
          const ok = await vscode.window.showWarningMessage(
            tr('确认执行 Hard Reset 到 {0}？未提交的工作区改动将被永久清除。', msg.hash.slice(0, 7)),
            { modal: true },
            tr('确认 Hard Reset'),
          );
          if (ok !== tr('确认 Hard Reset')) return;
        }
        await this.runBusy(tr('正在 Reset ({0})...', msg.mode), async () => {
          await resetToCommit(repo.root, msg.hash, msg.mode);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', tr('已 Reset ({0}) 到 {1}', msg.mode, msg.hash.slice(0, 7)));
        });
        break;
      }

      case 'timelineCreateTag': {
        const name = await vscode.window.showInputBox({
          prompt: tr('在提交 {0} 创建标签', msg.hash.slice(0, 7)),
          placeHolder: tr('例如 v1.0.0'),
          validateInput: (v) => (!v.trim() ? tr('标签名不能为空') : undefined),
        });
        if (!name?.trim()) return;
        await this.runBusy(tr('正在创建标签...'), async () => {
          await createTagAt(repo.root, name.trim(), msg.hash);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', tr('已创建标签 {0}', name.trim()));
        });
        break;
      }
    }
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
