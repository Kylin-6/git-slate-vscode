import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type {
  ExtToLogWebviewMessage,
  GitLogCommitRow,
  GitLogFilter,
  GitLogPanelState,
  GitRefsSummary,
  LogWebviewMessage,
} from '../shared/protocol.js';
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
import { sanitizeSettingValue } from '../shared/settings.js';
import type { CombinedDiffManager } from './combinedDiffManager.js';
import { buildWebviewHtml } from './webviewHtml.js';

const PAGE_SIZE = 200;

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

  private panel: vscode.WebviewPanel | undefined;
  private activeRepoId: string | null = null;
  private filter: GitLogFilter = { ...DEFAULT_FILTER };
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
          this.pushState();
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
        if (this.panel && e.affectsConfiguration('gitslate.graph.colorTheme')) {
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

    const panel = this.ensurePanel();
    panel.reveal(vscode.ViewColumn.Active);

    if (options.branchFilter !== undefined) {
      this.filter = { ...DEFAULT_FILTER, branch: options.branchFilter };
      this.highlightHash = undefined;
    } else if (options.pathFilter !== undefined) {
      this.filter = { ...DEFAULT_FILTER, path: options.pathFilter };
      this.highlightHash = undefined;
    } else if (options.hash) {
      this.highlightHash = options.hash;
      // Clear restrictive filters so the target commit is reachable
      if (this.filter.search || this.filter.author || this.filter.path || this.filter.date !== 'all') {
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
    if (state?.filter) {
      this.filter = { ...DEFAULT_FILTER, ...state.filter };
    }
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
      'Git 日志',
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
    panel.title = 'Git 日志';
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'gitslate-log.svg');
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview')],
    };
    panel.webview.html = buildWebviewHtml(panel.webview, this.extensionUri, 'log', 'Git 日志');

    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.panel = undefined;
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
      repoName: repo?.name ?? '未检测到仓库',
      refs: this.refs,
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
      branchColorTheme: sanitizeSettingValue(
        'graph.colorTheme',
        vscode.workspace.getConfiguration('gitslate').get('graph.colorTheme'),
      ),
    };
  }

  private pushState(): void {
    if (!this.panel) return;
    this.postMessage({ type: 'state', state: this.buildState() });
  }

  private async reloadAll(reloadRefs: boolean): Promise<void> {
    this.loadAbort?.abort();
    const repo = this.getActiveRepo();
    if (!repo) {
      this.loading = false;
      this.refs = EMPTY_REFS;
      this.commits = [];
      this.hasMore = false;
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
          limit: PAGE_SIZE,
          skip: 0,
          includeTotalCount: 'defer',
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
        this.panel.title = `Git 日志 · ${repo.name}`;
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

    this.loadingMore = true;
    this.pushState();

    try {
      const nextCount = this.commits.length + PAGE_SIZE;
      // Re-fetch up to nextCount so DAG lanes remain globally continuous without seams
      const page = await getCommitLogPage(repo.root, this.filter, {
        limit: nextCount,
        skip: 0,
        includeTotalCount: false,
      });
      this.commits = page.commits;
      this.hasMore = page.hasMore;
    } catch (err) {
      this.postToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      this.loadingMore = false;
      this.pushState();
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
      this.postToast('info', `${label}完成`);
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      this.postToast('error', text);
      void vscode.window.showErrorMessage(`GitSlate: ${text}`);
    }
  }

  private async handleMessage(msg: LogWebviewMessage): Promise<void> {
    const repo = this.getActiveRepo();

    switch (msg.type) {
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
        this.detailAbort?.abort();
        this.activeRepoId = msg.repoId;
        this.filter = { ...DEFAULT_FILTER };
        this.highlightHash = undefined;
        await this.reloadAll(true);
        return;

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
        this.postToast('info', '已复制到剪贴板');
        return;
    }

    if (!repo) return;

    switch (msg.type) {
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
            `当前分支${branchLabel}工作区中不存在 ${msg.path}（该文件属于其他分支或历史提交，可能已删除或重命名）`,
          );
          break;
        }
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fullPath));
        await vscode.window.showTextDocument(doc, { preview: false });
        break;
      }

      case 'checkout':
        await this.runGitAction(`切换到 ${msg.ref}`, (root) => checkoutRef(root, msg.ref));
        break;

      case 'createBranch': {
        const name = await vscode.window.showInputBox({
          prompt: `从 ${msg.hash.slice(0, 7)} 新建分支并切换`,
          placeHolder: '例如 feat/new-feature',
        });
        if (!name?.trim()) return;
        await this.runGitAction(`新建分支 ${name.trim()}`, (root) =>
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
            ? 'Hard（丢弃工作区和暂存区全部未提交改动）'
            : msg.mode === 'mixed'
              ? 'Mixed（保留工作区改动，清空暂存区）'
              : 'Soft（保留工作区与暂存区改动）';
        const confirm = await vscode.window.showWarningMessage(
          `确定要将当前分支 Reset (${modeDesc}) 到 ${msg.hash.slice(0, 7)} 吗？`,
          { modal: true },
          '确认 Reset',
        );
        if (confirm !== '确认 Reset') return;
        await this.runGitAction(`Reset (${msg.mode})`, (root) =>
          resetToCommit(root, msg.hash, msg.mode),
        );
        break;
      }

      case 'createTag': {
        const tagName = await vscode.window.showInputBox({
          prompt: `在提交 ${msg.hash.slice(0, 7)} 创建标签`,
          placeHolder: '例如 v1.0.0',
        });
        if (!tagName?.trim()) return;
        const tagMsg = await vscode.window.showInputBox({
          prompt: '标签说明（可选，留空创建轻量标签）',
          placeHolder: '留空直接回车即可',
        });
        await this.runGitAction(`创建标签 ${tagName.trim()}`, (root) =>
          createTagAt(root, tagName.trim(), msg.hash, tagMsg),
        );
        break;
      }

      case 'stashApply':
        await this.runGitAction(`应用贮藏 ${msg.ref}`, (root) => stashApply(root, msg.ref));
        break;

      case 'stashPop':
        await this.runGitAction(`弹出贮藏 ${msg.ref}`, (root) => stashPop(root, msg.ref));
        break;

      case 'stashDrop': {
        const confirm = await vscode.window.showWarningMessage(
          `确定要删除贮藏 ${msg.ref} 吗？此操作不可撤销。`,
          { modal: true },
          '删除贮藏',
        );
        if (confirm !== '删除贮藏') return;
        await this.runGitAction(`删除贮藏 ${msg.ref}`, (root) => stashDrop(root, msg.ref));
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
