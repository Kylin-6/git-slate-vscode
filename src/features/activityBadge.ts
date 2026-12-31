import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';
import type { RepoStatusSnapshot } from '../shared/protocol.js';
import { sanitizeSettingValue, type ActivityBadgeMode } from '../shared/settings.js';
import type { RepoStore } from '../state/store.js';

export const ACTIVITY_BADGE_VIEW_ID = 'gitslate.activityBadge';

export interface BadgeTargetView {
  setBadge(badge: vscode.ViewBadge | undefined): boolean;
  getActiveRepoId?: () => string | null;
  readonly onDidChangeResolved: vscode.Event<boolean>;
  readonly onDidChangeActiveRepo?: vscode.Event<string | null>;
}

export function computeActivityBadge(
  snapshots: Iterable<Pick<RepoStatusSnapshot, 'changes' | 'untracked'>>,
): vscode.ViewBadge | undefined {
  let totalChanges = 0;
  let totalConflicts = 0;
  let dirtyRepos = 0;

  for (const snapshot of snapshots) {
    const count = snapshot.changes.length + snapshot.untracked.length;
    if (count <= 0) {
      continue;
    }
    totalChanges += count;
    dirtyRepos += 1;
    for (const file of snapshot.changes) {
      if (file.conflicted) {
        totalConflicts += 1;
      }
    }
  }

  if (totalChanges === 0) {
    return undefined;
  }

  const details: string[] = [];
  if (dirtyRepos > 1) {
    details.push(tr('{0} 个仓库', dirtyRepos));
  }
  if (totalConflicts > 0) {
    details.push(tr('含 {0} 个冲突', totalConflicts));
  }
  const suffix = details.length > 0 ? `（${details.join('，')}）` : '';

  return {
    value: totalChanges,
    tooltip: tr('GitSlate: {0} 个未提交更改{1}', totalChanges, suffix),
  };
}

/**
 * Displays the total uncommitted change count on the GitSlate Activity Bar icon.
 *
 * VS Code does not resolve a WebviewView until the user first opens the sidebar,
 * so a hidden TreeView anchor renders the badge immediately on startup and hands
 * ownership over to the WebviewView once resolved (avoiding duplicate badges and
 * keeping the badge attached if the user moves the Commit view).
 */
export class ActivityBadgeController implements vscode.Disposable {
  private readonly fallbackView: vscode.TreeView<never>;
  private readonly disposables: vscode.Disposable[] = [];
  private mode: ActivityBadgeMode;

  constructor(
    private readonly store: Pick<
      RepoStore,
      'getRepos' | 'getSnapshot' | 'onDidChangeRepos' | 'onDidUpdateSnapshot'
    >,
    private readonly commitView: BadgeTargetView,
    initialMode?: ActivityBadgeMode,
  ) {
    this.mode = initialMode ?? this.readConfiguredMode();

    const emptyProvider: vscode.TreeDataProvider<never> = {
      getTreeItem: () => {
        throw new Error('Activity badge anchor view has no items');
      },
      getChildren: () => [],
    };
    this.fallbackView = vscode.window.createTreeView(ACTIVITY_BADGE_VIEW_ID, {
      treeDataProvider: emptyProvider,
    });

    this.disposables.push(
      this.fallbackView,
      this.store.onDidChangeRepos(() => this.refresh()),
      this.store.onDidUpdateSnapshot(() => this.refresh()),
      this.commitView.onDidChangeResolved(() => this.refresh()),
    );

    if (this.commitView.onDidChangeActiveRepo) {
      this.disposables.push(this.commitView.onDidChangeActiveRepo(() => this.refresh()));
    }

    if (vscode.workspace?.onDidChangeConfiguration) {
      this.disposables.push(
        vscode.workspace.onDidChangeConfiguration((e) => {
          if (e.affectsConfiguration('gitslate.sidebar.activityBadge')) {
            this.mode = this.readConfiguredMode();
            this.refresh();
          }
        }),
      );
    }

    this.refresh();
  }

  private readConfiguredMode(): ActivityBadgeMode {
    const raw = vscode.workspace?.getConfiguration?.('gitslate')?.get('sidebar.activityBadge');
    return sanitizeSettingValue('sidebar.activityBadge', raw);
  }

  setMode(mode: ActivityBadgeMode): void {
    this.mode = mode;
    this.refresh();
  }

  refresh(): void {
    let badge: vscode.ViewBadge | undefined;

    if (this.mode !== 'off') {
      const snapshots: RepoStatusSnapshot[] = [];
      if (this.mode === 'active' && this.commitView.getActiveRepoId) {
        const activeId = this.commitView.getActiveRepoId();
        const snapshot = activeId ? this.store.getSnapshot(activeId) : undefined;
        if (snapshot) {
          snapshots.push(snapshot);
        }
      } else {
        for (const repo of this.store.getRepos()) {
          const snapshot = this.store.getSnapshot(repo.id);
          if (snapshot) {
            snapshots.push(snapshot);
          }
        }
      }
      badge = computeActivityBadge(snapshots);
    }

    if (this.commitView.setBadge(badge)) {
      this.fallbackView.badge = undefined;
    } else {
      this.fallbackView.badge = badge;
    }
  }

  dispose(): void {
    this.commitView.setBadge(undefined);
    this.fallbackView.badge = undefined;
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
