import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { RepoStatusSnapshot, RepoSummary } from '../shared/protocol.js';
import { discoverReposInFolders, type DiscoveredRepo } from '../git/repoDiscovery.js';
import { hasNonIgnoredPaths, toRepoRelativePosixPath } from '../git/ignore.js';
import { isPathInside, normalizePathKey, tryNativeRealpath } from '../git/pathUtils.js';
import { getRepoStatus } from '../git/status.js';
import { listBranches } from '../git/branch.js';
import { listWorktrees } from '../git/worktree.js';
import { getLastCommit, listStashes } from '../git/operations.js';
import { detectRepoOperation } from '../git/conflict.js';

const WORKTREE_DEBOUNCE_MS = 180;
const WORKTREE_MAX_WAIT_MS = 800;

export class RepoStore implements vscode.Disposable {
  private repos = new Map<string, DiscoveredRepo>();
  private snapshots = new Map<string, RepoStatusSnapshot>();
  private fsWatchers = new Map<string, fs.FSWatcher[]>();
  private vsWatchers = new Map<string, vscode.FileSystemWatcher[]>();
  private refreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private pendingPaths = new Map<string, Set<string>>();
  private pathTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private pathBatchStartedAt = new Map<string, number>();
  private inFlightRefresh = new Map<string, Promise<RepoStatusSnapshot | undefined>>();
  private queuedRefresh = new Set<string>();
  private abortControllers = new Map<string, AbortController>();
  private autoRefreshEnabled = true;
  private disposables: vscode.Disposable[] = [];

  private readonly _onDidChangeRepos = new vscode.EventEmitter<void>();
  readonly onDidChangeRepos = this._onDidChangeRepos.event;

  private readonly _onDidUpdateSnapshot = new vscode.EventEmitter<RepoStatusSnapshot>();
  readonly onDidUpdateSnapshot = this._onDidUpdateSnapshot.event;

  private readonly _onDidHeadChange = new vscode.EventEmitter<string>();
  readonly onDidHeadChange = this._onDidHeadChange.event;

  constructor() {
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        void this.discover().then(() => this.refreshAll());
      }),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (!this.autoRefreshEnabled) return;
        const repo = this.findRepoForPath(doc.uri.fsPath);
        if (repo) {
          this.scheduleRefresh(repo.id, 120);
        }
      }),
      vscode.workspace.onDidCreateFiles((e) => {
        if (!this.autoRefreshEnabled) return;
        for (const f of e.files) {
          const repo = this.findRepoForPath(f.fsPath);
          if (repo) {
            this.scheduleRefresh(repo.id, 150);
          }
        }
      }),
      vscode.workspace.onDidDeleteFiles((e) => {
        if (!this.autoRefreshEnabled) return;
        for (const f of e.files) {
          const repo = this.findRepoForPath(f.fsPath);
          if (repo) {
            this.scheduleRefresh(repo.id, 150);
          }
        }
      }),
      vscode.workspace.onDidRenameFiles((e) => {
        if (!this.autoRefreshEnabled) return;
        for (const f of e.files) {
          const repo = this.findRepoForPath(f.newUri.fsPath) ?? this.findRepoForPath(f.oldUri.fsPath);
          if (repo) {
            this.scheduleRefresh(repo.id, 150);
          }
        }
      }),
      vscode.window.onDidChangeWindowState((state) => {
        if (!this.autoRefreshEnabled) return;
        if (state.focused) {
          for (const repoId of this.repos.keys()) {
            this.scheduleRefresh(repoId, 250);
          }
        }
      }),
    );
  }

  setAutoRefreshEnabled(enabled: boolean): void {
    this.autoRefreshEnabled = enabled;
  }

  getRepos(): RepoSummary[] {
    return Array.from(this.repos.values()).map((r) => ({
      id: r.id,
      name: r.name,
      root: r.root,
    }));
  }

  getRepo(repoId: string): DiscoveredRepo | undefined {
    return this.repos.get(repoId);
  }

  getSnapshot(repoId: string): RepoStatusSnapshot | undefined {
    return this.snapshots.get(repoId);
  }

  private matchRepoByPrefix(absPath: string): DiscoveredRepo | undefined {
    let best: DiscoveredRepo | undefined;
    let bestKeyLen = -1;
    for (const repo of this.repos.values()) {
      if (isPathInside(repo.root, absPath)) {
        const keyLen = normalizePathKey(repo.root).length;
        if (!best || keyLen > bestKeyLen) {
          best = repo;
          bestKeyLen = keyLen;
        }
      }
    }
    return best;
  }

  findRepoForPath(filePath: string): DiscoveredRepo | undefined {
    const direct = this.matchRepoByPrefix(filePath);
    if (direct) {
      return direct;
    }
    const real = tryNativeRealpath(filePath);
    return real ? this.matchRepoByPrefix(real) : undefined;
  }

  async discover(): Promise<void> {
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    const discovered = await discoverReposInFolders(folders);

    const nextIds = new Set(discovered.map((r) => r.id));
    for (const oldId of Array.from(this.repos.keys())) {
      if (!nextIds.has(oldId)) {
        this.disposeWatchers(oldId);
        this.repos.delete(oldId);
        this.snapshots.delete(oldId);
      }
    }

    for (const repo of discovered) {
      const existed = this.repos.has(repo.id);
      this.repos.set(repo.id, repo);
      if (!existed) {
        this.setupRepoWatchers(repo);
      }
    }

    this._onDidChangeRepos.fire();
  }

  private setupRepoWatchers(repo: DiscoveredRepo): void {
    const fsList: fs.FSWatcher[] = [];
    const vsList: vscode.FileSystemWatcher[] = [];

    // 1) Top-level git metadata dirs (HEAD, index, MERGE_HEAD, packed-refs, etc.)
    const gitMetaDirs = new Set<string>([repo.gitDir, repo.gitCommonDir]);
    for (const dir of gitMetaDirs) {
      try {
        const watcher = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
          if (!this.autoRefreshEnabled) return;
          const name = typeof filename === 'string' ? filename : '';
          if (name.endsWith('.lock')) {
            return;
          }
          this.scheduleRefresh(repo.id, 120);
        });
        watcher.on('error', () => {
          // Ignore transient watcher errors
        });
        fsList.push(watcher);
      } catch {
        // Ignore unwatchable path
      }
    }

    // 2) Recursive watchers for git refs (supports nested names like feat/foo) and linked worktrees
    const recursiveGitDirs = [
      path.join(repo.gitCommonDir, 'refs'),
      path.join(repo.gitCommonDir, 'worktrees'),
    ];
    for (const dir of recursiveGitDirs) {
      if (!fs.existsSync(dir)) {
        continue;
      }
      try {
        const watcher = vscode.workspace.createFileSystemWatcher(
          new vscode.RelativePattern(vscode.Uri.file(dir), '**'),
        );
        const onGitRefChange = (uri: vscode.Uri) => {
          if (!this.autoRefreshEnabled) return;
          if (uri.fsPath.endsWith('.lock')) {
            return;
          }
          this.scheduleRefresh(repo.id, 140);
        };
        watcher.onDidChange(onGitRefChange);
        watcher.onDidCreate(onGitRefChange);
        watcher.onDidDelete(onGitRefChange);
        vsList.push(watcher);
      } catch {
        // Ignore unwatchable path
      }
    }

    // 3) Working-tree watcher so external/terminal/agent/script edits show up immediately
    try {
      const worktreeWatcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(repo.root), '**'),
      );
      const onWorktreeEvent = (uri: vscode.Uri) => {
        this.enqueueWorkingTreePath(repo.id, uri.fsPath);
      };
      worktreeWatcher.onDidChange(onWorktreeEvent);
      worktreeWatcher.onDidCreate(onWorktreeEvent);
      worktreeWatcher.onDidDelete(onWorktreeEvent);
      vsList.push(worktreeWatcher);
    } catch {
      // Ignore unwatchable working tree
    }

    this.fsWatchers.set(repo.id, fsList);
    this.vsWatchers.set(repo.id, vsList);
  }

  private enqueueWorkingTreePath(repoId: string, filePath: string): void {
    if (!this.autoRefreshEnabled) {
      return;
    }
    const repo = this.repos.get(repoId);
    if (!repo) {
      return;
    }
    const rel = toRepoRelativePosixPath(repo.root, filePath);
    if (!rel) {
      return;
    }

    let bucket = this.pendingPaths.get(repoId);
    if (!bucket) {
      bucket = new Set<string>();
      this.pendingPaths.set(repoId, bucket);
    }
    bucket.add(rel);

    const now = Date.now();
    let startedAt = this.pathBatchStartedAt.get(repoId);
    if (startedAt === undefined) {
      startedAt = now;
      this.pathBatchStartedAt.set(repoId, startedAt);
    }

    const existing = this.pathTimers.get(repoId);
    if (existing) {
      clearTimeout(existing);
    }

    const remainingMaxWait = WORKTREE_MAX_WAIT_MS - (now - startedAt);
    const delay = Math.max(0, Math.min(WORKTREE_DEBOUNCE_MS, remainingMaxWait));
    const timer = setTimeout(() => {
      void this.flushWorkingTreePaths(repoId);
    }, delay);
    this.pathTimers.set(repoId, timer);
  }

  private async flushWorkingTreePaths(repoId: string): Promise<void> {
    this.pathTimers.delete(repoId);
    this.pathBatchStartedAt.delete(repoId);

    const bucket = this.pendingPaths.get(repoId);
    if (!bucket || bucket.size === 0) {
      return;
    }
    const paths = Array.from(bucket);
    bucket.clear();

    const repo = this.repos.get(repoId);
    if (!repo) {
      return;
    }

    const relevant = await hasNonIgnoredPaths(repo.root, paths);
    if (!relevant || !this.repos.has(repoId)) {
      return;
    }

    this.scheduleRefresh(repoId, 40);
  }

  private disposeWatchers(repoId: string): void {
    const fsList = this.fsWatchers.get(repoId);
    if (fsList) {
      for (const w of fsList) {
        w.close();
      }
      this.fsWatchers.delete(repoId);
    }
    const vsList = this.vsWatchers.get(repoId);
    if (vsList) {
      for (const w of vsList) {
        w.dispose();
      }
      this.vsWatchers.delete(repoId);
    }
    const timer = this.refreshTimers.get(repoId);
    if (timer) {
      clearTimeout(timer);
      this.refreshTimers.delete(repoId);
    }
    const pathTimer = this.pathTimers.get(repoId);
    if (pathTimer) {
      clearTimeout(pathTimer);
      this.pathTimers.delete(repoId);
    }
    this.pathBatchStartedAt.delete(repoId);
    this.pendingPaths.delete(repoId);
    this.queuedRefresh.delete(repoId);

    const ctrl = this.abortControllers.get(repoId);
    if (ctrl) {
      ctrl.abort();
      this.abortControllers.delete(repoId);
    }
  }

  scheduleRefresh(repoId: string, delayMs = 150): void {
    const existing = this.refreshTimers.get(repoId);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      this.refreshTimers.delete(repoId);
      void this.refreshRepo(repoId);
    }, delayMs);
    this.refreshTimers.set(repoId, timer);
  }

  async refreshAll(): Promise<void> {
    await Promise.all(Array.from(this.repos.keys()).map((id) => this.refreshRepo(id)));
  }

  async refreshRepo(repoId: string): Promise<RepoStatusSnapshot | undefined> {
    const repo = this.repos.get(repoId);
    if (!repo) {
      return undefined;
    }

    // Explicit refreshes also cover pending watcher timers from the same operation.
    clearTimeout(this.refreshTimers.get(repoId));
    this.refreshTimers.delete(repoId);

    // Coalesce concurrent refreshes instead of aborting in-flight work so rapid
    // file-save bursts never starve status/badge updates.
    const existing = this.inFlightRefresh.get(repoId);
    if (existing) {
      this.queuedRefresh.add(repoId);
      return existing.then(() => this.inFlightRefresh.get(repoId) ?? this.snapshots.get(repoId));
    }

    let run!: Promise<RepoStatusSnapshot | undefined>;
    run = (async (): Promise<RepoStatusSnapshot | undefined> => {
      try {
        return await this.executeRefresh(repoId);
      } finally {
        if (this.inFlightRefresh.get(repoId) === run) {
          this.inFlightRefresh.delete(repoId);
        }
        if (this.queuedRefresh.delete(repoId) && this.repos.has(repoId)) {
          void this.refreshRepo(repoId);
        }
      }
    })();

    this.inFlightRefresh.set(repoId, run);
    return run;
  }

  private async executeRefresh(repoId: string): Promise<RepoStatusSnapshot | undefined> {
    const repo = this.repos.get(repoId);
    if (!repo) {
      return undefined;
    }

    const ctrl = new AbortController();
    this.abortControllers.set(repoId, ctrl);

    try {
      const [status, lastCommit, stashes, branches, hasSubmodules] = await Promise.all([
        getRepoStatus(repo.root, ctrl.signal),
        getLastCommit(repo.root, ctrl.signal),
        listStashes(repo.root, ctrl.signal),
        listBranches(repo.root, ctrl.signal),
        fs.promises.lstat(path.join(repo.root, '.gitmodules')).then((s) => s.isFile(), () => false),
      ]);
      if (ctrl.signal.aborted) {
        return undefined;
      }

      const currentChangeCount = status.changes.length + status.untracked.length;
      const conflictCount = status.changes.filter((c) => c.conflicted).length;
      const [worktrees, operationState] = await Promise.all([
        listWorktrees(repo.root, currentChangeCount, ctrl.signal),
        detectRepoOperation(repo.gitDir, conflictCount),
      ]);

      if (ctrl.signal.aborted) {
        return undefined;
      }

      const prevHead = this.snapshots.get(repoId)?.headOid;
      const snapshot: RepoStatusSnapshot = {
        repoId: repo.id,
        repoRoot: repo.root,
        repoName: repo.name,
        branch: status.branch.branch,
        headOid: status.branch.headOid,
        upstream: status.branch.upstream,
        ahead: status.branch.ahead,
        behind: status.branch.behind,
        isDetached: status.branch.isDetached,
        changes: status.changes,
        untracked: status.untracked,
        worktrees,
        hasSubmodules,
        stashes,
        localBranches: branches.localBranches,
        remoteBranches: branches.remoteBranches,
        operationState,
        lastCommit,
        totalAdditions: status.totalAdditions,
        totalDeletions: status.totalDeletions,
        updatedAt: Date.now(),
      };

      this.snapshots.set(repoId, snapshot);
      if (prevHead !== undefined && prevHead !== snapshot.headOid) {
        this._onDidHeadChange.fire(repo.root);
      }
      this._onDidUpdateSnapshot.fire(snapshot);
      return snapshot;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || ctrl.signal.aborted) {
        return undefined;
      }
      return this.snapshots.get(repoId);
    } finally {
      if (this.abortControllers.get(repoId) === ctrl) {
        this.abortControllers.delete(repoId);
      }
    }
  }

  dispose(): void {
    const repoIds = new Set<string>([
      ...this.fsWatchers.keys(),
      ...this.vsWatchers.keys(),
      ...this.refreshTimers.keys(),
      ...this.pathTimers.keys(),
      ...this.abortControllers.keys(),
    ]);
    for (const id of repoIds) {
      this.disposeWatchers(id);
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this._onDidChangeRepos.dispose();
    this._onDidUpdateSnapshot.dispose();
    this._onDidHeadChange.dispose();
  }
}
