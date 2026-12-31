import { tr } from '../shared/i18n.js';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { confirmPatch, savePatch } from '../features/patch.js';
import { autoStashWarning } from '../features/recovery.js';
import { runBatch, selectedRange, selectCommits, squashSelection } from '../git/batch.js';
import { fileCommitPatch, treePatch } from '../git/patch.js';
import { runGit } from '../git/runner.js';
import { openReference } from '../features/links.js';
import type {
  ExtToLogWebviewMessage,
  GitLogCommitRow,
  GitLogFilter,
  GitLogPanelState,
  GitRefsSummary,
  LogWebviewMessage,
} from '../shared/protocol.js';
import { AutoStashConflict, detectRepoOperation } from '../git/conflict.js';
import { prepareFixup, commitFixup, prepareRebase, applyRebase, currentBranchState, hasTrackedChanges } from '../git/rebase.js';
import { foldFixups, type RebasePlan } from '../shared/rebase.js';
import { getGitRefsSummary } from '../git/branch.js';
import { getCommitDetail, getCommitLogPage, getRangeCompareDetail } from '../git/log.js';
import {
  checkoutRef,
  cherryPickCommit,
  createBranchAt,
  createTagAt,
  resetToCommit,
  revertCommit,
  stashApply,
  stashDrop,
  stashPop,
} from '../git/operations.js';
import type { RepoStore } from '../state/store.js';
import { pathsEqual } from '../git/pathUtils.js';
import { readSetting } from '../configuration.js';
import type { CombinedDiffManager } from './combinedDiffManager.js';
import { buildWebviewHtml } from './webviewHtml.js';

function defaultExcludedRefs(): string[] {
  return readSetting('log.excludedBranches').map((name) => name.startsWith('refs/') ? name : `refs/heads/${name}`);
}

function pageSettings() {
  const large = readSetting('performance.largeRepository');
  return {
    limit: large ? 100 : 200,
    includeTotalCount: large ? false : 'defer',
    pinnedBranches: readSetting('graph.pinnedBranches'),
  } as const;
}

const EMPTY_REFS: GitRefsSummary = {
  localBranches: [],
  remoteBranches: [],
  tags: [],
  stashes: [],
  authors: [],
};

const DEFAULT_FILTER: GitLogFilter = {
  search: '',
  branch: '',
  author: '',
  date: 'all',
  path: '',
};

export interface SerializedGitLogState {
  repoId?: string | null;
  filter?: GitLogFilter;
}

export class GitLogPanelManager implements vscode.Disposable {
  public static readonly viewType = 'gitslate.gitLog';

  private rewriteBusy = false;
  private rebase?: { root: string; plan: RebasePlan };
  private panel: vscode.WebviewPanel | undefined;
  private activeRepoId: string | null = null;
  private filter: GitLogFilter = { ...DEFAULT_FILTER };
  private loadedRepoId: string | null = null;
  private refs: GitRefsSummary = EMPTY_REFS;
  private commits: GitLogCommitRow[] = [];
  private hasMore = false;
  private totalCount: number | null = null;
  private loading = false;
  private loadingMore = false;
  private highlightHash: string | undefined;
  private loadAbort: AbortController | undefined;
  private detailAbort: AbortController | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly store: RepoStore,
    private readonly diffManager: CombinedDiffManager,
  ) {
    this.disposables.push(
      this.store.onDidChangeRepos(() => {
        if (this.panel) {
          this.ensureValidRepo();
          if (this.loadedRepoId !== this.activeRepoId) void this.reloadAll(true);
          else this.pushState();
        }
      }),
      this.store.onDidUpdateSnapshot((snapshot) => {
        if (this.panel && snapshot.repoId === this.activeRepoId) {
          this.pushState();
        }
      }),
      this.store.onDidHeadChange((repoRoot) => {
        const activeRoot = this.getActiveRepo()?.root;
        if (this.panel && activeRoot && pathsEqual(activeRoot, repoRoot)) {
          void this.reloadAll(false);
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!this.panel) return;
        if (e.affectsConfiguration('gitslate.log.excludedBranches')) {
          this.filter = { ...this.filter, excludedRefs: defaultExcludedRefs() };
        }
        if (e.affectsConfiguration('gitslate.log.excludedBranches') ||
            e.affectsConfiguration('gitslate.performance.largeRepository') ||
            e.affectsConfiguration('gitslate.graph.pinnedBranches')) {
          void this.reloadAll(false);
        } else if (e.affectsConfiguration('gitslate.graph.colorTheme') ||
                   e.affectsConfiguration('gitslate.autolinks') || e.affectsConfiguration('gitslate.log')) {
          this.pushState();
        }
      }),
    );
  }

  async open(
    options: { repoRoot?: string; hash?: string; pathFilter?: string; branchFilter?: string } = {},
  ): Promise<void> {
    if (options.repoRoot) {
      const found = this.store.findRepoForPath(options.repoRoot);
      if (found) {
        this.activeRepoId = found.id;
      }
    }
    this.ensureValidRepo();

    if (!this.panel || this.loadedRepoId !== this.activeRepoId) {
      this.filter = { ...DEFAULT_FILTER, excludedRefs: defaultExcludedRefs() };
    }
    const panel = this.ensurePanel();
    panel.reveal(vscode.ViewColumn.Active);

    if (options.branchFilter !== undefined) {
      this.filter = { ...DEFAULT_FILTER, branch: options.branchFilter, excludedRefs: defaultExcludedRefs() };
      this.highlightHash = undefined;
    } else if (options.pathFilter !== undefined) {
      this.filter = { ...DEFAULT_FILTER, path: options.pathFilter, excludedRefs: defaultExcludedRefs() };
      this.highlightHash = undefined;
    } else if (options.hash) {
      this.highlightHash = options.hash;
      // Clear restrictive filters so the target commit is reachable
      if (this.filter.search || this.filter.author || this.filter.path || this.filter.date !== 'all' || this.filter.branch || this.filter.excludedRefs?.length) {
        this.filter = { ...DEFAULT_FILTER };
      }
    }

    await this.reloadAll(true);

    if (options.hash) {
      await this.locateAndFocusCommit(options.hash);
    }
  }

  async deserialize(
    webviewPanel: vscode.WebviewPanel,
    state: SerializedGitLogState | undefined,
  ): Promise<void> {
    if (this.panel && this.panel !== webviewPanel) {
      this.panel.dispose();
    }
    if (state?.repoId) {
      this.activeRepoId = state.repoId;
    }
    this.filter = { ...DEFAULT_FILTER, excludedRefs: defaultExcludedRefs(), ...state?.filter };
    this.attachPanel(webviewPanel);
    this.ensureValidRepo();
    await this.reloadAll(true);
  }

  private ensureValidRepo(): void {
    const repos = this.store.getRepos();
    if (repos.length === 0) {
      this.activeRepoId = null;
      return;
    }
    if (!this.activeRepoId || !repos.some((r) => r.id === this.activeRepoId)) {
      this.activeRepoId = repos[0].id;
    }
  }

  getFocusedRepoId(): string | null {
    return this.panel?.active ? this.activeRepoId : null;
  }

  private getActiveRepo() {
    this.ensureValidRepo();
    return this.activeRepoId ? this.store.getRepo(this.activeRepoId) : undefined;
  }

  private ensurePanel(): vscode.WebviewPanel {
    if (this.panel) {
      return this.panel;
    }
    const panel = vscode.window.createWebviewPanel(
      GitLogPanelManager.viewType,
      tr('Git 日志'),
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview')],
      },
    );
    this.attachPanel(panel);
    return panel;
  }

  private attachPanel(panel: vscode.WebviewPanel): void {
    this.panel = panel;
    panel.title = tr('Git 日志');
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'gitslate-log.svg');
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview')],
    };
    panel.webview.html = buildWebviewHtml(panel, this.extensionUri, 'log', tr('Git 日志'));

    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.panel = undefined;
        this.rebase = undefined;
        this.loadAbort?.abort();
        this.detailAbort?.abort();
      }
    });

    panel.webview.onDidReceiveMessage((msg: LogWebviewMessage) => {
      void this.handleMessage(msg);
    });
  }

  private postMessage(msg: ExtToLogWebviewMessage): void {
    void this.panel?.webview.postMessage(msg);
  }

  private postToast(level: 'info' | 'error', text: string): void {
    this.postMessage({ type: 'toast', level, text });
  }

  private buildState(): GitLogPanelState {
    const repos = this.store.getRepos();
    const repo = this.getActiveRepo();
    const snapshot = repo ? this.store.getSnapshot(repo.id) : undefined;
    const uncommittedFiles = snapshot ? [...snapshot.changes, ...snapshot.untracked] : [];

    return {
      repos,
      activeRepoId: this.activeRepoId,
      repoRoot: repo?.root ?? null,
      repoName: repo?.name ?? tr('未检测到仓库'),
      refs: this.refs,
      autolinks: readSetting('autolinks'),
      rowHeight: readSetting('log.rowHeight'),
      columns: readSetting('log.columns'),
      foldLinearHistory: readSetting('log.foldLinearHistory'),
      filter: this.filter,
      commits: this.commits,
      hasMore: this.hasMore,
      totalLoaded: this.commits.length,
      totalCount: this.totalCount,
      uncommittedCount: uncommittedFiles.length,
      uncommittedFiles,
      loading: this.loading,
      loadingMore: this.loadingMore,
      highlightHash: this.highlightHash,
      branchColorTheme: readSetting('graph.colorTheme'),
    };
  }

  private pushState(): void {
    if (!this.panel) return;
    this.postMessage({ type: 'state', state: this.buildState() });
  }

  private async reloadAll(reloadRefs: boolean): Promise<void> {
    this.loadAbort?.abort();
    this.loadingMore = false;
    const repo = this.getActiveRepo();
    if (this.loadedRepoId !== this.activeRepoId) {
      this.detailAbort?.abort();
      this.loadedRepoId = this.activeRepoId;
      this.refs = EMPTY_REFS;
      this.commits = [];
      this.hasMore = false;
      this.totalCount = null;
      reloadRefs = true;
    }
    if (!repo) {
      this.loading = false;
      this.totalCount = 0;
      this.pushState();
      return;
    }

    const ctrl = new AbortController();
    this.loadAbort = ctrl;

    this.loading = true;
    this.pushState();

    try {
      const [refsResult, pageResult] = await Promise.all([
        reloadRefs ? getGitRefsSummary(repo.root, ctrl.signal) : Promise.resolve(this.refs),
        getCommitLogPage(repo.root, this.filter, {
          ...pageSettings(),
          skip: 0,
          tips: this.store.getSnapshot(repo.id),
          signal: ctrl.signal,
        }),
      ]);

      if (ctrl.signal.aborted) return;

      this.refs = refsResult;
      this.commits = pageResult.commits;
      this.hasMore = pageResult.hasMore;
      this.totalCount = pageResult.totalCount;
      void pageResult.pendingCount?.then((count) => {
        if (ctrl.signal.aborted || count === null) return;
        this.totalCount = count;
        this.postMessage({ type: 'totalCount', count });
      });
      if (this.panel) {
        this.panel.title = tr('Git 日志 · {0}', repo.name);
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || ctrl.signal.aborted) return;
      this.postToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      if (!ctrl.signal.aborted) {
        this.loading = false;
        this.pushState();
      }
    }
  }

  private async loadMore(): Promise<void> {
    if (this.loading || this.loadingMore || !this.hasMore) return;
    const repo = this.getActiveRepo();
    if (!repo) return;

    // Pagination belongs to the same repository and filter as the initial page.
    const signal = this.loadAbort?.signal;
    this.loadingMore = true;
    this.pushState();

    try {
      const prefs = pageSettings();
      const page = await getCommitLogPage(repo.root, this.filter, {
        ...prefs,
        limit: this.commits.length + prefs.limit,
        previous: this.commits,
        includeTotalCount: false,
        tips: this.refs,
        signal,
      });
      if (signal?.aborted) return;
      this.commits = page.commits;
      this.hasMore = page.hasMore;
    } catch (err) {
      if (!signal?.aborted) this.postToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      if (!signal?.aborted) {
        this.loadingMore = false;
        this.pushState();
      }
    }
  }

  private async locateAndFocusCommit(hash: string): Promise<void> {
    const repo = this.getActiveRepo();
    if (!repo) return;

    const match = this.commits.find(
      (c) => c.hash === hash || c.hash.startsWith(hash) || c.shortHash === hash,
    );
    if (!match) {
      // If commit is deeper than first page, search directly by hash so user always lands on it
      this.filter = { ...DEFAULT_FILTER, search: hash.slice(0, 12) };
      await this.reloadAll(false);
    }

    const target = this.commits.find(
      (c) => c.hash === hash || c.hash.startsWith(hash) || c.shortHash === hash,
    );
    const resolvedHash = target?.hash ?? hash;
    this.highlightHash = resolvedHash;
    this.postMessage({ type: 'focusCommit', hash: resolvedHash });

    await this.loadDetail(repo.root, resolvedHash);
  }

  private async loadDetail(repoRoot: string, hash: string, compareTo?: string): Promise<void> {
    this.detailAbort?.abort();
    const ctrl = new AbortController();
    this.detailAbort = ctrl;
    try {
      if (compareTo) {
        const detail = await getRangeCompareDetail(repoRoot, hash, compareTo, ctrl.signal);
        if (!ctrl.signal.aborted) this.postMessage({ type: 'rangeDetail', detail });
      } else {
        const detail = await getCommitDetail(repoRoot, hash, ctrl.signal);
        if (!ctrl.signal.aborted) this.postMessage({ type: 'commitDetail', detail });
      }
    } catch (err) {
      if (!ctrl.signal.aborted) this.postToast('error', err instanceof Error ? err.message : String(err));
    }
  }

  private async runGitAction(
    label: string,
    fn: (repoRoot: string) => Promise<void>,
  ): Promise<void> {
    const repo = this.getActiveRepo();
    if (!repo) return;
    try {
      await fn(repo.root);
      await this.store.refreshRepo(repo.id);
      await this.reloadAll(true);
      this.postToast('info', tr('{0}完成', label));
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      this.postToast('error', text);
      void vscode.window.showErrorMessage(`GitSlate: ${text}`);
    }
  }

  private async editHistory(
    repo: { id: string; root: string },
    msg: Extract<LogWebviewMessage, { type: 'prepareRebase' | 'createFixup' | 'applyRebase' | 'batch' }>,
  ): Promise<void> {
    if (this.rewriteBusy || msg.repoId !== repo.id) return;
    this.rewriteBusy = true;
    this.postMessage({ type: 'rebaseBusy', busy: true });
    let refresh = false;
    try {
      if (msg.type === 'batch') {
        const rows = selectCommits(this.commits, msg.hashes);
        const { action } = msg;
        if (action === 'messages' || action === 'hashes') {
          const hashes = rows.map((r) => r.hash);
          const text = action === 'hashes' ? hashes.join('\n') :
            (await runGit(['log', '--no-walk=unsorted', '--format=%B', ...hashes], { cwd: repo.root })).stdout.trimEnd();
          await vscode.env.clipboard.writeText(text);
          this.postToast('info', tr('已复制 {0} 条提交的{1}', rows.length, action === 'hashes' ? tr('提交号') : tr('完整说明')));
          return;
        }
        if (action === 'diff' || action === 'export') {
          const range = await selectedRange(repo.root, rows);
          if (action === 'diff') await this.diffManager.openRangeDiff(repo.root, range.from, range.to);
          else await savePatch(repo.root, await treePatch(repo.root, range), `commits-${rows.length}`);
          return;
        }
        if (action === 'squash') {
          const plan = await prepareRebase(repo.root, rows.at(-1)!.hash);
          const steps = squashSelection(plan, rows);
          if (this.activeRepoId !== repo.id || !this.panel) return;
          this.rebase = { root: repo.root, plan };
          this.postMessage({ type: 'rebasePlan', plan: { ...plan, steps } });
          return;
        }
        if (action !== 'revert' && action !== 'cherry-pick') return;
        if (rows.some((c) => c.parents.length > 1)) throw new Error(tr('请排除合并提交再批量操作'));
        const expected = await currentBranchState(repo.root);
        if (await hasTrackedChanges(repo.root)) throw new Error(tr('请先提交或贮藏工作区和暂存区的改动'));
        const sequence = action === 'revert' ? rows : rows.slice().reverse();
        const detail = sequence.map((r, i) => `${i + 1}. ${r.hash.slice(0, 8)} ${r.subject}`).join('\n');
        const confirmed = await vscode.window.showWarningMessage(
          tr('在 {0} 上依次执行 {1} 次 {2}？', expected.branch, rows.length, action),
          { modal: true, detail: tr('{0}\n将创建恢复点。发生冲突时可在侧栏继续或中止。', detail) }, tr('按此顺序执行'),
        );
        if (confirmed !== tr('按此顺序执行') || this.activeRepoId !== repo.id) return;
        refresh = true;
        const backup = await runBatch(repo.root, rows, action, expected);
        this.postToast('info', tr('已完成 {0} 次 {1}，已保存恢复点 {2}', rows.length, action, backup.split('/').pop()));
        return;
      }

      if (msg.type === 'applyRebase') {
        const pending = this.rebase;
        if (!pending || pending.root !== repo.root) throw new Error(tr('仓库已变化，请重新打开变基计划'));
        const { plan } = pending;
        const dropped = msg.steps.filter((step) => step.action === 'drop').length;
        const published = plan.published ? tr('检测到已推送的提交。改写后将影响协作者！\n') : '';
        const autoStash = await hasTrackedChanges(repo.root);
        const decision = await vscode.window.showWarningMessage(
          tr('改写 {0} 的 {1} 条提交？', plan.branch, plan.steps.length),
          { modal: true, detail: tr('{0}将删除 {1} 条提交，执行前会保存恢复引用。不会自动推送。{2}', published, dropped, autoStash ? '\n' + autoStashWarning() : '') },
          autoStash ? tr('自动贮藏并变基') : tr('执行变基'),
        );
        if (!decision || this.activeRepoId !== repo.id || this.rebase !== pending) return;
        refresh = true;
        const backup = await applyRebase(repo.root, plan, msg.steps, autoStash);
        this.rebase = undefined;
        this.postMessage({ type: 'rebasePlan', plan: null });
        void vscode.window.showInformationMessage(tr('GitSlate: 变基完成。恢复引用 {0}', backup));
        return;
      }

      if (msg.type === 'createFixup') {
        const target = await prepareFixup(repo.root, msg.hash);
        const mode = await vscode.window.showInformationMessage(
          tr('用全部已暂存改动修正 {0}？', msg.hash.slice(0, 7)),
          { modal: true, detail: tr('{0}\n{1}\n将创建新提交，稍后可在交互式变基中合并。', target.subject, target.summary) },
          'Fixup', 'Squash',
        );
        if (!mode || this.activeRepoId !== repo.id) return;
        refresh = true;
        await commitFixup(repo.root, target, mode === 'Fixup' ? 'fixup' : 'squash');
        const organize = await vscode.window.showInformationMessage(
          tr('GitSlate: 已创建 {0} 提交', mode), tr('预览自动合并'),
        );
        if (!organize) return;
      }

      const plan = await prepareRebase(repo.root, msg.hash);
      if (this.activeRepoId !== repo.id || !this.panel) return;
      this.rebase = { root: repo.root, plan };
      const steps = foldFixups(plan.steps);
      if (msg.type === 'prepareRebase' && msg.reword) steps[0] = { ...steps[0], action: 'reword' };
      this.postMessage({ type: 'rebasePlan', plan: { ...plan, steps } });
    } catch (err) {
      const gitDir = this.store.getRepo(repo.id)?.gitDir;
      if (err instanceof AutoStashConflict || (gitDir && (await detectRepoOperation(gitDir, 0))?.type === 'rebase')) {
        this.rebase = undefined;
        this.postMessage({ type: 'rebasePlan', plan: null });
      }
      void vscode.window.showErrorMessage(`GitSlate: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.rewriteBusy = false;
      this.postMessage({ type: 'rebaseBusy', busy: false });
      if (refresh) {
        await this.store.refreshRepo(repo.id);
        if (this.activeRepoId === repo.id) await this.reloadAll(true);
      }
    }
  }

  private async handleMessage(msg: LogWebviewMessage): Promise<void> {
    const repo = this.getActiveRepo();

    switch (msg.type) {
      case 'openReference': {
        const root = repo?.root;
        if (root) await openReference(root, msg.reference);
        return;
      }

      case 'ready':
        if (this.commits.length === 0 && !this.loading) {
          await this.reloadAll(true);
        } else {
          this.pushState();
        }
        return;

      case 'refresh':
        if (repo) {
          await this.store.refreshRepo(repo.id);
        }
        await this.reloadAll(true);
        return;

      case 'selectRepo':
        this.activeRepoId = msg.repoId;
        this.filter = { ...DEFAULT_FILTER, excludedRefs: defaultExcludedRefs() };
        this.highlightHash = undefined;
        await this.reloadAll(true);
        return;

      case 'pickExcludedBranches': {
        const options = [...this.refs.localBranches, ...this.refs.remoteBranches]
          .filter((b) => !b.isCurrent)
          .map((b) => ({
            label: b.name, fullName: b.fullName, description: b.isRemote ? tr('远程') : tr('本地'),
            picked: this.filter.excludedRefs?.includes(b.fullName),
          }));
        const selected = await vscode.window.showQuickPick(options, {
          title: tr('从全部分支中排除…'), canPickMany: true,
          placeHolder: tr('仅隐藏这些分支独有的历史，仍保留其他引用可达的提交'),
        });
        if (!selected || repo?.id !== this.activeRepoId) return;
        this.filter = { ...this.filter, branch: '', excludedRefs: selected.map((b) => b.fullName) };
        await this.reloadAll(false);
        return;
      }

      case 'setFilter':
        this.filter = msg.filter;
        this.highlightHash = undefined;
        await this.reloadAll(false);
        return;

      case 'loadMore':
        await this.loadMore();
        return;

      case 'copyText':
        await vscode.env.clipboard.writeText(msg.text);
        this.postToast('info', tr('已复制到剪贴板'));
        return;
    }

    if (!repo) return;

    switch (msg.type) {
      case 'recoverHistory':
        if (msg.repoId !== repo.id) return;
        await vscode.commands.executeCommand('gitslate.recoverHistory', repo.id);
        if (this.activeRepoId === repo.id) await this.reloadAll(true);
        break;

      case 'pickFile':
      case 'exportCommit': {
        if (msg.repoId !== repo.id) return;
        const row = this.commits.find((c) => c.hash === msg.hash);
        if (!row) return;
        try {
          if (msg.type === 'pickFile') {
            const patch = await fileCommitPatch(repo.root, row.hash, msg.path);
            if (await confirmPatch(repo.root, patch, row.hash)) {
              await this.store.refreshRepo(repo.id);
              this.postToast('info', tr('已拣选并暂存 {0}', msg.path));
            }
          } else {
            const range = await selectedRange(repo.root, [row]);
            await savePatch(repo.root, await treePatch(repo.root, range), row.shortHash);
          }
        } catch (error) {
          void vscode.window.showErrorMessage(`GitSlate: ${error instanceof Error ? error.message : String(error)}`);
        }
        break;
      }

      case 'batch':
      case 'createFixup':
      case 'prepareRebase':
      case 'applyRebase':
        await this.editHistory(repo, msg);
        break;

      case 'selectCommit':
        await this.loadDetail(repo.root, msg.hash);
        break;

      case 'compareCommits':
        await this.loadDetail(repo.root, msg.hashA, msg.hashB);
        break;

      case 'openCommitDiff':
        await this.diffManager.openCommitDiff(repo.root, msg.hash, msg.focusPath);
        break;

      case 'openRangeDiff':
        await this.diffManager.openRangeDiff(repo.root, msg.fromHash, msg.toHash, msg.focusPath);
        break;

      case 'openWorkingDiff':
        await this.diffManager.openWorkingDiff(repo.root, { focusPath: msg.focusPath });
        break;

      case 'openFile': {
        const fullPath = path.join(repo.root, msg.path);
        const exists = await fs
          .access(fullPath)
          .then(() => true)
          .catch(() => false);
        if (!exists) {
          const branch = this.store.getSnapshot(repo.id)?.branch;
          const branchLabel = branch ? ` (${branch})` : '';
          this.postToast(
            'info',
            tr('当前分支{0}工作区中不存在 {1}（该文件属于其他分支或历史提交，可能已删除或重命名）', branchLabel, msg.path),
          );
          break;
        }
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fullPath));
        await vscode.window.showTextDocument(doc, { preview: false });
        break;
      }

      case 'checkout':
        await this.runGitAction(tr('切换到 {0}', msg.ref), (root) => checkoutRef(root, msg.ref));
        break;

      case 'createBranch': {
        const name = await vscode.window.showInputBox({
          prompt: tr('从 {0} 新建分支并切换', msg.hash.slice(0, 7)),
          placeHolder: tr('例如 feat/new-feature'),
        });
        if (!name?.trim()) return;
        await this.runGitAction(tr('新建分支 {0}', name.trim()), (root) =>
          createBranchAt(root, name.trim(), msg.hash, true),
        );
        break;
      }

      case 'cherryPick':
        await this.runGitAction(`Cherry-pick ${msg.hash.slice(0, 7)}`, (root) =>
          cherryPickCommit(root, msg.hash),
        );
        break;

      case 'revert':
        await this.runGitAction(`Revert ${msg.hash.slice(0, 7)}`, (root) =>
          revertCommit(root, msg.hash),
        );
        break;

      case 'reset': {
        const modeDesc =
          msg.mode === 'hard'
            ? tr('Hard（丢弃工作区和暂存区全部未提交改动）')
            : msg.mode === 'mixed'
              ? tr('Mixed（保留工作区改动，清空暂存区）')
              : tr('Soft（保留工作区与暂存区改动）');
        const confirm = await vscode.window.showWarningMessage(
          tr('确定要将当前分支 Reset ({0}) 到 {1} 吗？', modeDesc, msg.hash.slice(0, 7)),
          { modal: true },
          tr('确认 Reset'),
        );
        if (confirm !== tr('确认 Reset')) return;
        await this.runGitAction(`Reset (${msg.mode})`, (root) =>
          resetToCommit(root, msg.hash, msg.mode),
        );
        break;
      }

      case 'createTag': {
        const tagName = await vscode.window.showInputBox({
          prompt: tr('在提交 {0} 创建标签', msg.hash.slice(0, 7)),
          placeHolder: tr('例如 v1.0.0'),
        });
        if (!tagName?.trim()) return;
        const tagMsg = await vscode.window.showInputBox({
          prompt: tr('标签说明（可选，留空创建轻量标签）'),
          placeHolder: tr('留空直接回车即可'),
        });
        await this.runGitAction(tr('创建标签 {0}', tagName.trim()), (root) =>
          createTagAt(root, tagName.trim(), msg.hash, tagMsg),
        );
        break;
      }

      case 'stashApply':
        await this.runGitAction(tr('应用贮藏 {0}', msg.ref), (root) => stashApply(root, msg.ref));
        break;

      case 'stashPop':
        await this.runGitAction(tr('弹出贮藏 {0}', msg.ref), (root) => stashPop(root, msg.ref));
        break;

      case 'stashDrop': {
        const confirm = await vscode.window.showWarningMessage(
          tr('确定要删除贮藏 {0} 吗？此操作不可撤销。', msg.ref),
          { modal: true },
          tr('删除贮藏'),
        );
        if (confirm !== tr('删除贮藏')) return;
        await this.runGitAction(tr('删除贮藏 {0}', msg.ref), (root) => stashDrop(root, msg.ref));
        break;
      }
    }
  }

  dispose(): void {
    this.loadAbort?.abort();
    this.panel?.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
