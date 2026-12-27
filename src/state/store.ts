import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { RepoStatusSnapshot, RepoSummary } from '../shared/protocol.js';
import { discoverReposInFolders, type DiscoveredRepo } from '../git/repoDiscovery.js';
import { getRepoStatus } from '../git/status.js';
import { listBranches } from '../git/branch.js';
import { listWorktrees } from '../git/worktree.js';
import { getLastCommit, listStashes } from '../git/operations.js';
import { detectRepoOperation } from '../git/conflict.js';

export class RepoStore implements vscode.Disposable {
  private repos = new Map<string, DiscoveredRepo>();
  private snapshots = new Map<string, RepoStatusSnapshot>();
  private watchers = new Map<string, fs.FSWatcher[]>();
  private refreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private abortControllers = new Map<string, AbortController>();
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
        const repo = this.findRepoForPath(doc.uri.fsPath);
        if (repo) {
          this.scheduleRefresh(repo.id, 150);
        }
      }),
      vscode.workspace.onDidCreateFiles((e) => {
        for (const f of e.files) {
          const repo = this.findRepoForPath(f.fsPath);
          if (repo) {
            this.scheduleRefresh(repo.id, 200);
          }
        }
      }),
      vscode.workspace.onDidDeleteFiles((e) => {
        for (const f of e.files) {
          const repo = this.findRepoForPath(f.fsPath);
          if (repo) {
            this.scheduleRefresh(repo.id, 200);
          }
        }
      }),
      vscode.workspace.onDidRenameFiles((e) => {
        for (const f of e.files) {
          const repo = this.findRepoForPath(f.newUri.fsPath) ?? this.findRepoForPath(f.oldUri.fsPath);
          if (repo) {
            this.scheduleRefresh(repo.id, 200);
          }
        }
      }),
      vscode.window.onDidChangeWindowState((state) => {
        if (state.focused) {
          for (const repoId of this.repos.keys()) {
            this.scheduleRefresh(repoId, 300);
          }
        }
      }),
    );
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

  findRepoForPath(filePath: string): DiscoveredRepo | undefined {
    const abs = path.resolve(filePath);
    let best: DiscoveredRepo | undefined;
    for (const repo of this.repos.values()) {
      if (abs === repo.root || abs.startsWith(repo.root + path.sep)) {
        if (!best || repo.root.length > best.root.length) {
          best = repo;
        }
      }
    }
    return best;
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
        this.setupGitWatchers(repo);
      }
    }

    this._onDidChangeRepos.fire();
  }

  private setupGitWatchers(repo: DiscoveredRepo): void {
    const list: fs.FSWatcher[] = [];
    const watchTargets = new Set<string>([
      repo.gitDir,
      repo.gitCommonDir,
      path.join(repo.gitCommonDir, 'refs', 'heads'),
      path.join(repo.gitCommonDir, 'refs', 'remotes'),
      path.join(repo.gitCommonDir, 'worktrees'),
    ]);

    for (const dir of watchTargets) {
      try {
        const watcher = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
          const name = typeof filename === 'string' ? filename : '';
          // Ignore temporary lock files spinning rapidly
          if (name.endsWith('.lock')) {
            return;
          }
          this.scheduleRefresh(repo.id, 180);
        });
        watcher.on('error', () => {
          // Ignore transient watcher errors
        });
        list.push(watcher);
      } catch {
        // Ignore unwatchable path
      }
    }

    this.watchers.set(repo.id, list);
  }

  private disposeWatchers(repoId: string): void {
    const list = this.watchers.get(repoId);
    if (list) {
      for (const w of list) {
        w.close();
      }
      this.watchers.delete(repoId);
    }
    const timer = this.refreshTimers.get(repoId);
    if (timer) {
      clearTimeout(timer);
      this.refreshTimers.delete(repoId);
    }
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

    // Explicit refreshes also cover pending watcher events from the same operation.
    clearTimeout(this.refreshTimers.get(repoId));
    this.refreshTimers.delete(repoId);
    const prevCtrl = this.abortControllers.get(repoId);
    if (prevCtrl) {
      prevCtrl.abort();
    }
    const ctrl = new AbortController();
    this.abortControllers.set(repoId, ctrl);

    try {
      const [status, lastCommit, stashes, branches] = await Promise.all([
        getRepoStatus(repo.root, ctrl.signal),
        getLastCommit(repo.root, ctrl.signal),
        listStashes(repo.root, ctrl.signal),
        listBranches(repo.root, ctrl.signal),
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
    for (const id of Array.from(this.watchers.keys())) {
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
