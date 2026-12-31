import * as vscode from 'vscode';
import type {
  GitLogCommitRow,
  RepoStatusSnapshot,
  TimelineBranchScope,
  TimelineSidebarState,
} from '../shared/protocol.js';
import { getTimelineLogPage, resolveTimelineBaseCommit } from '../git/log.js';
import type { TimelineDefaultScope } from '../shared/settings.js';

const PAGE_SIZE = 80;

export class TimelineController implements vscode.Disposable {
  private branchScope: TimelineBranchScope;
  private commits: GitLogCommitRow[] = [];
  private baseCommitHash: string | null = null;
  private hasMore = false;
  private loading = false;
  private loadingMore = false;
  private lastReloadKey = '';
  private loadAbort: AbortController | undefined;

  constructor(
    private readonly onDidChange: () => void,
    private readonly getDefaultScope: () => TimelineDefaultScope = () => 'auto',
  ) {
    this.branchScope = this.getDefaultScope();
  }

  applyDefaultScope(scope: TimelineDefaultScope): void {
    this.branchScope = scope;
    this.lastReloadKey = '';
  }

  getState(): TimelineSidebarState {
    return {
      branchScope: this.branchScope,
      baseCommitHash: this.baseCommitHash,
      commits: this.commits,
      hasMore: this.hasMore,
      loading: this.loading,
      loadingMore: this.loadingMore,
    };
  }

  resetForRepoSwitch(): void {
    this.loadAbort?.abort();
    this.loading = false;
    this.loadingMore = false;
    this.branchScope = this.getDefaultScope();
    this.commits = [];
    this.baseCommitHash = null;
    this.hasMore = false;
    this.lastReloadKey = '';
  }

  private computeKey(repoRoot: string | null, snapshot: RepoStatusSnapshot | null): string {
    return [
      repoRoot ?? '',
      snapshot?.headOid ?? '',
      snapshot?.branch ?? '',
      snapshot?.upstream ?? '',
      snapshot?.ahead ?? 0,
      snapshot?.behind ?? 0,
      this.branchScope,
    ].join('|');
  }

  async maybeReload(
    repoRoot: string | null,
    snapshot: RepoStatusSnapshot | null,
    force = false,
  ): Promise<void> {
    const key = this.computeKey(repoRoot, snapshot);
    if (!force && key === this.lastReloadKey) {
      return;
    }
    await this.reload(repoRoot, snapshot);
  }

  async reload(repoRoot: string | null, snapshot: RepoStatusSnapshot | null): Promise<void> {
    this.loadingMore = false;
    if (!repoRoot) {
      this.loadAbort?.abort();
      this.commits = [];
      this.baseCommitHash = null;
      this.hasMore = false;
      this.loading = false;
      this.lastReloadKey = '';
      this.onDidChange();
      return;
    }

    this.lastReloadKey = this.computeKey(repoRoot, snapshot);
    this.loadAbort?.abort();
    const ctrl = new AbortController();
    this.loadAbort = ctrl;

    this.loading = this.commits.length === 0;
    this.onDidChange();

    try {
      const [page, baseHash] = await Promise.all([
        getTimelineLogPage(repoRoot, {
          scope: this.branchScope,
          upstream: snapshot?.upstream ?? null,
          includeUpstream: (snapshot?.behind ?? 0) > 0,
          tips: snapshot ?? undefined,
          limit: PAGE_SIZE,
          skip: 0,
          signal: ctrl.signal,
        }),
        this.branchScope === 'auto'
          ? resolveTimelineBaseCommit(
              repoRoot,
              snapshot?.branch ?? null,
              snapshot?.upstream ?? null,
              ctrl.signal,
            )
          : Promise.resolve(null),
      ]);

      if (ctrl.signal.aborted) return;

      this.commits = page.commits;
      this.hasMore = page.hasMore;
      this.baseCommitHash = baseHash;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || ctrl.signal.aborted) return;
      throw err;
    } finally {
      if (!ctrl.signal.aborted) {
        this.loading = false;
        this.onDidChange();
      }
    }
  }

  async loadMore(repoRoot: string, snapshot: RepoStatusSnapshot | null): Promise<void> {
    if (this.loading || this.loadingMore || !this.hasMore) return;

    const signal = this.loadAbort?.signal;
    this.loadingMore = true;
    this.onDidChange();

    try {
      const nextCount = this.commits.length + PAGE_SIZE;
      const page = await getTimelineLogPage(repoRoot, {
        scope: this.branchScope,
        upstream: snapshot?.upstream ?? null,
        includeUpstream: (snapshot?.behind ?? 0) > 0,
        limit: nextCount,
        tips: snapshot ?? undefined,
        skip: 0,
        signal,
      });
      if (signal?.aborted) return;
      this.commits = page.commits;
      this.hasMore = page.hasMore;
    } catch (error) {
      if (!signal?.aborted) throw error;
    } finally {
      if (!signal?.aborted) {
        this.loadingMore = false;
        this.onDidChange();
      }
    }
  }

  async selectBranchScope(
    repoRoot: string,
    snapshot: RepoStatusSnapshot,
  ): Promise<void> {
    interface ScopePickItem extends vscode.QuickPickItem {
      scope?: TimelineBranchScope;
    }

    const items: ScopePickItem[] = [
      {
        label: `$(git-branch) 自动`,
        description: `当前分支 (${snapshot.branch}，落后时含上游)${this.branchScope === 'auto' ? ' · 已选' : ''}`,
        scope: 'auto',
      },
      {
        label: `$(target) 仅当前分支`,
        description: `仅 HEAD (${snapshot.branch})${this.branchScope === 'current' ? ' · 已选' : ''}`,
        scope: 'current',
      },
      {
        label: `$(repo-forked) 全部`,
        description: `所有本地与远程分支${this.branchScope === 'all' ? ' · 已选' : ''}`,
        scope: 'all',
      },
    ];

    if (snapshot.localBranches.length > 0) {
      items.push({ label: '本地分支', kind: vscode.QuickPickItemKind.Separator });
      for (const br of snapshot.localBranches) {
        items.push({
          label: `${br.isCurrent ? '$(check)' : '$(git-branch)'} ${br.name}`,
          description:
            this.branchScope === br.name
              ? '已选'
              : br.upstream
                ? `→ ${br.upstream}`
                : undefined,
          scope: br.name,
        });
      }
    }

    if (snapshot.remoteBranches.length > 0) {
      items.push({ label: '远程分支', kind: vscode.QuickPickItemKind.Separator });
      for (const br of snapshot.remoteBranches) {
        items.push({
          label: `$(cloud) ${br.name}`,
          description: this.branchScope === br.name ? '已选' : undefined,
          scope: br.name,
        });
      }
    }

    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: '选择时间线要显示的分支范围',
      matchOnDescription: true,
    });

    if (picked?.scope) {
      this.branchScope = picked.scope;
      await this.reload(repoRoot, snapshot);
    }
  }

  async toggleAllBranches(
    repoRoot: string,
    snapshot: RepoStatusSnapshot | null,
  ): Promise<void> {
    this.branchScope = this.branchScope === 'all' ? 'auto' : 'all';
    await this.reload(repoRoot, snapshot);
  }

  dispose(): void {
    this.loadAbort?.abort();
  }
}
