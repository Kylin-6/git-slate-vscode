import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type {
  CommitSidebarState,
  CommitWebviewMessage,
  ExtToCommitWebviewMessage,
  InspectSidebarState,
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
  checkoutBranch,
  checkoutRef,
  cherryPickCommit,
  commitSelectedPaths,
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
        if (
          e.affectsConfiguration('gitslate.sidebar.showWorktrees') ||
          e.affectsConfiguration('gitslate.sidebar.showStashes') ||
          e.affectsConfiguration('gitslate.sidebar.showBranches') ||
          e.affectsConfiguration('gitslate.sidebar.showTimeline') ||
          e.affectsConfiguration('gitslate.sidebar.showInspectTab')
        ) {
          if (e.affectsConfiguration('gitslate.sidebar.showTimeline')) {
            void this.syncTimeline(true);
          }
          dirty = true;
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
      webviewView.webview,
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

    return {
      repos,
      activeRepoId,
      snapshot,
      commitMode: this.changelist.getCommitMode(),
      viewMode: this.changelist.getViewMode(),
      selectedPaths,
      draftMessage,
      amend,
      busy: this.busy,
      busyMessage: this.busyMessage,
      timeline: this.timeline.getState(),
      inspect: this.inspect.getState(),
      sidebarVisibility: (() => {
        const cfg = vscode.workspace.getConfiguration('gitslate');
        return {
          worktrees: sanitizeSettingValue('sidebar.showWorktrees', cfg.get('sidebar.showWorktrees')),
          stashes: sanitizeSettingValue('sidebar.showStashes', cfg.get('sidebar.showStashes')),
          branches: sanitizeSettingValue('sidebar.showBranches', cfg.get('sidebar.showBranches')),
          timeline: sanitizeSettingValue('sidebar.showTimeline', cfg.get('sidebar.showTimeline')),
          inspectTab: sanitizeSettingValue('sidebar.showInspectTab', cfg.get('sidebar.showInspectTab')),
        };
      })(),
      branchColorTheme: sanitizeSettingValue(
        'graph.colorTheme',
        vscode.workspace.getConfiguration('gitslate').get('graph.colorTheme'),
      ),
    };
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

  private async handleMessage(msg: CommitWebviewMessage): Promise<void> {
    const activeRepoId = this.getActiveRepoId();
    const repo = activeRepoId ? this.store.getRepo(activeRepoId) : undefined;
    const snapshot = activeRepoId ? this.store.getSnapshot(activeRepoId) : undefined;

    switch (msg.type) {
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
          `确定将 ${msg.currentRelPath} 恢复到提交 ${shortHash} 的内容吗？当前工作区中该文件的未提交更改将被覆盖。`,
          { modal: true },
          '恢复到此版本',
        );
        if (confirm !== '恢复到此版本') return;
        await this.runBusy(`正在恢复到 ${shortHash}...`, async () => {
          await restoreFileToCommit(targetRepoRoot, msg.hash, msg.pathAtCommit, msg.currentRelPath);
          const targetRepo = this.store.findRepoForPath(targetRepoRoot);
          if (targetRepo) {
            await this.store.refreshRepo(targetRepo.id);
          }
          await this.inspect.refresh();
          this.postToast('info', `已将 ${path.basename(msg.currentRelPath)} 恢复到 ${shortHash}`);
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
          this.postToast('info', `当前工作区中不存在 ${msg.path}`);
          return;
        }
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fullPath));
        await vscode.window.showTextDocument(doc, { preview: false });
        return;
      }

      case 'refresh':
        await this.runBusy('正在刷新...', async () => {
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

      case 'toggleSelect':
        if (activeRepoId) {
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
        if (activeRepoId) {
          this.changelist.setDraftMessage(activeRepoId, msg.message);
        }
        return;

      case 'setAmend':
        if (activeRepoId) {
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

      case 'openSettings':
        await vscode.commands.executeCommand('gitslate.openSettings');
        return;

      case 'copyText':
        await vscode.env.clipboard.writeText(msg.text);
        this.postToast('info', '已复制到剪贴板');
        return;
    }

    if (!repo || !activeRepoId) {
      return;
    }

    switch (msg.type) {
      case 'commit': {
        await this.runBusy(msg.push ? '正在提交并推送...' : '正在提交...', async () => {
          const mode = this.changelist.getCommitMode();
          if (mode === 'changelist') {
            await commitSelectedPaths(repo.root, {
              message: msg.message,
              paths: msg.paths,
              amend: msg.amend,
            });
          } else {
            await commitStaged(repo.root, {
              message: msg.message,
              amend: msg.amend,
            });
          }

          this.changelist.setDraftMessage(activeRepoId, '');
          this.changelist.setAmend(activeRepoId, false);

          if (msg.push) {
            if (snapshot && !snapshot.upstream && !snapshot.isDetached) {
              await publishBranch(repo.root, snapshot.branch);
            } else {
              await pushRepo(repo.root);
            }
          }

          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', msg.push ? '已提交并推送' : '提交成功');
        });
        break;
      }

      case 'undoLastCommit': {
        await this.runBusy('正在撤销上次提交...', async () => {
          const prevSubject = snapshot?.lastCommit?.subject ?? '';
          await undoLastCommit(repo.root);
          if (prevSubject && !this.changelist.getDraftMessage(activeRepoId)) {
            this.changelist.setDraftMessage(activeRepoId, prevSubject);
          }
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', '已撤销上次提交，改动已保留在工作区');
        });
        break;
      }

      case 'syncAction': {
        const labels = {
          publish: '正在发布分支...',
          push: '正在推送...',
          pull: '正在拉取...',
          fetch: '正在抓取远程更新...',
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
          this.postToast('info', '同步完成');
        });
        break;
      }

      case 'stagePaths':
        await this.runBusy('正在暂存...', async () => {
          await stagePaths(repo.root, msg.paths);
          await this.store.refreshRepo(activeRepoId);
        });
        break;

      case 'unstagePaths':
        await this.runBusy('正在取消暂存...', async () => {
          await unstagePaths(repo.root, msg.paths);
          await this.store.refreshRepo(activeRepoId);
        });
        break;

      case 'discardPaths': {
        const confirm = await vscode.window.showWarningMessage(
          `确定要丢弃 ${msg.paths.length} 个文件的更改吗？此操作不可撤销。`,
          { modal: true },
          '丢弃更改',
        );
        if (confirm !== '丢弃更改') return;
        await this.runBusy('正在丢弃更改...', async () => {
          await discardPaths(repo.root, msg.paths, Boolean(msg.untracked));
          await this.store.refreshRepo(activeRepoId);
        });
        break;
      }

      case 'addToGitignore':
        await this.runBusy('正在更新 .gitignore...', async () => {
          await addToGitignore(repo.root, msg.path);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', `已将 ${msg.path} 加入 .gitignore`);
        });
        break;

      case 'openFile': {
        const fullPath = path.join(repo.root, msg.path);
        const exists = await fs
          .access(fullPath)
          .then(() => true)
          .catch(() => false);
        if (!exists) {
          this.postToast('info', `当前工作区中不存在 ${msg.path}（该文件已被删除或移动）`);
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
          msg.action === 'continue' ? '继续' : msg.action === 'skip' ? '跳过' : '中止';
        if (msg.action === 'abort') {
          const confirm = await vscode.window.showWarningMessage(
            `确定要中止当前 ${msg.opType} 操作吗？未保存的合并进度将丢失。`,
            { modal: true },
            '确认中止',
          );
          if (confirm !== '确认中止') return;
        }
        await this.runBusy(`正在${actionLabel}...`, async () => {
          await runConflictOperation(repo.root, msg.opType, msg.action);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', `已${actionLabel} ${msg.opType}`);
        });
        break;
      }

      case 'stashCreate': {
        const stashMsg = await vscode.window.showInputBox({
          prompt: '输入贮藏说明（可选）',
          placeHolder: '例如 WIP: 调试电机电流环',
        });
        if (stashMsg === undefined) return;
        await this.runBusy('正在创建贮藏...', async () => {
          await stashPush(repo.root, { message: stashMsg, includeUntracked: true });
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', '已贮藏当前工作区更改');
        });
        break;
      }

      case 'stashApply':
        await this.runBusy('正在应用贮藏...', async () => {
          await stashApply(repo.root, msg.ref);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', `已应用 ${msg.ref}`);
        });
        break;

      case 'stashPop':
        await this.runBusy('正在弹出贮藏...', async () => {
          await stashPop(repo.root, msg.ref);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', `已弹出 ${msg.ref}`);
        });
        break;

      case 'stashDrop': {
        const confirm = await vscode.window.showWarningMessage(
          `确定要删除贮藏 ${msg.ref} 吗？此操作不可撤销。`,
          { modal: true },
          '删除贮藏',
        );
        if (confirm !== '删除贮藏') return;
        await this.runBusy('正在删除贮藏...', async () => {
          await stashDrop(repo.root, msg.ref);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', `已删除 ${msg.ref}`);
        });
        break;
      }

      case 'createWorktree': {
        await promptCreateWorktree(this.store, activeRepoId);
        break;
      }

      case 'removeWorktree': {
        const confirm = await vscode.window.showWarningMessage(
          `确定要移除工作树 ${msg.worktreePath} 吗？`,
          { modal: true },
          '移除',
          '强制移除',
        );
        if (!confirm) return;
        await this.runBusy('正在移除工作树...', async () => {
          await removeWorktree(repo.root, msg.worktreePath, confirm === '强制移除');
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', '工作树已移除');
        });
        break;
      }

      case 'pruneWorktrees':
        await this.runBusy('正在清理失效工作树...', async () => {
          await pruneWorktrees(repo.root);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', '已清理工作树');
        });
        break;

      case 'branchCheckout':
        await this.runBusy('正在切换分支...', async () => {
          const checkedOut = await checkoutBranch(repo.root, msg.name, Boolean(msg.isRemote));
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', `已切换到分支 ${checkedOut}`);
        });
        break;

      case 'branchCreate': {
        const fromRef = msg.fromRef ?? 'HEAD';
        const name = await vscode.window.showInputBox({
          prompt: `从 ${fromRef} 创建新分支`,
          placeHolder: '例如 feat/my-feature',
        });
        if (!name?.trim()) return;
        const cleanName = name.trim();
        await this.runBusy('正在创建分支...', async () => {
          await createBranchAt(repo.root, cleanName, fromRef, true);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', `已创建并切换到分支 ${cleanName}`);
        });
        break;
      }

      case 'branchDelete': {
        const choice = await vscode.window.showWarningMessage(
          `确定要删除本地分支 "${msg.name}" 吗？`,
          { modal: true },
          '删除',
          '强制删除 (-D)',
        );
        if (!choice) return;
        await this.runBusy('正在删除分支...', async () => {
          await deleteBranch(repo.root, msg.name, choice === '强制删除 (-D)');
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', `已删除分支 ${msg.name}`);
        });
        break;
      }

      case 'branchRename': {
        const nextName = await vscode.window.showInputBox({
          prompt: `重命名分支 "${msg.name}"`,
          value: msg.name,
        });
        const trimmed = nextName?.trim();
        if (!trimmed || trimmed === msg.name) return;
        await this.runBusy('正在重命名分支...', async () => {
          await renameBranch(repo.root, msg.name, trimmed);
          await this.store.refreshRepo(activeRepoId);
          this.postToast('info', `分支已重命名为 ${trimmed}`);
        });
        break;
      }

      case 'branchMerge':
        await this.runBusy('正在合并分支...', async () => {
          try {
            await mergeBranch(repo.root, msg.name);
            this.postToast('info', `已将 ${msg.name} 合并到当前分支`);
          } finally {
            await this.store.refreshRepo(activeRepoId);
          }
        });
        break;

      case 'branchRebase': {
        const confirm = await vscode.window.showWarningMessage(
          `确定要将当前分支变基 (Rebase) 到 "${msg.name}" 吗？`,
          { modal: true },
          '确认变基',
        );
        if (confirm !== '确认变基') return;
        await this.runBusy('正在变基...', async () => {
          try {
            await rebaseOntoBranch(repo.root, msg.name);
            this.postToast('info', `已变基到 ${msg.name}`);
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
        await this.runBusy('正在刷新时间线...', async () => {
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
        await this.runBusy('正在检出...', async () => {
          await checkoutRef(repo.root, msg.ref);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', `已检出 ${msg.ref.slice(0, 12)}`);
        });
        break;

      case 'timelineCreateBranch': {
        const name = await vscode.window.showInputBox({
          prompt: `从 ${msg.hash.slice(0, 7)} 新建分支`,
          placeHolder: '例如 feat/my-feature',
          validateInput: (v) => (!v.trim() ? '分支名不能为空' : undefined),
        });
        if (!name?.trim()) return;
        await this.runBusy('正在创建分支...', async () => {
          await createBranchAt(repo.root, name.trim(), msg.hash);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', `已创建并切换到分支 ${name.trim()}`);
        });
        break;
      }

      case 'timelineCherryPick':
        await this.runBusy('正在 Cherry-pick...', async () => {
          await cherryPickCommit(repo.root, msg.hash);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', `已 Cherry-pick ${msg.hash.slice(0, 7)}`);
        });
        break;

      case 'timelineRevert':
        await this.runBusy('正在 Revert...', async () => {
          await revertCommit(repo.root, msg.hash);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', `已 Revert ${msg.hash.slice(0, 7)}`);
        });
        break;

      case 'timelineReset': {
        if (msg.mode === 'hard') {
          const ok = await vscode.window.showWarningMessage(
            `确认执行 Hard Reset 到 ${msg.hash.slice(0, 7)}？未提交的工作区改动将被永久清除。`,
            { modal: true },
            '确认 Hard Reset',
          );
          if (ok !== '确认 Hard Reset') return;
        }
        await this.runBusy(`正在 Reset (${msg.mode})...`, async () => {
          await resetToCommit(repo.root, msg.hash, msg.mode);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', `已 Reset (${msg.mode}) 到 ${msg.hash.slice(0, 7)}`);
        });
        break;
      }

      case 'timelineCreateTag': {
        const name = await vscode.window.showInputBox({
          prompt: `在提交 ${msg.hash.slice(0, 7)} 创建标签`,
          placeHolder: '例如 v1.0.0',
          validateInput: (v) => (!v.trim() ? '标签名不能为空' : undefined),
        });
        if (!name?.trim()) return;
        await this.runBusy('正在创建标签...', async () => {
          await createTagAt(repo.root, name.trim(), msg.hash);
          await this.store.refreshRepo(activeRepoId);
          await this.timeline.reload(repo.root, this.store.getSnapshot(activeRepoId) ?? null);
          this.postToast('info', `已创建标签 ${name.trim()}`);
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
