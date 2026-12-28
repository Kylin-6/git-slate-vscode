import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';
import type { FileChange, RepoStatusSnapshot, RepoSummary } from '../../src/shared/protocol.js';
import {
  ACTIVITY_BADGE_VIEW_ID,
  ActivityBadgeController,
  computeActivityBadge,
  type BadgeTargetView,
} from '../../src/features/activityBadge.js';

interface MockTreeView {
  badge?: vscode.ViewBadge;
  dispose: ReturnType<typeof vi.fn>;
}

let createdTreeViewId: string | undefined;
let mockFallbackView: MockTreeView;

vi.mock('vscode', () => ({
  workspace: {
    getConfiguration: () => ({ get: () => undefined }),
    onDidChangeConfiguration: vi.fn(() => ({ dispose: vi.fn() })),
  },
  window: {
    createTreeView: vi.fn((viewId: string) => {
      createdTreeViewId = viewId;
      return mockFallbackView;
    }),
  },
}));

function makeFile(path: string, opts: { untracked?: boolean; conflicted?: boolean } = {}): FileChange {
  return {
    path,
    indexStatus: opts.untracked ? '?' : 'M',
    workTreeStatus: opts.untracked ? '?' : 'M',
    status: opts.conflicted ? '!' : opts.untracked ? 'U' : 'M',
    untracked: Boolean(opts.untracked),
    staged: false,
    unstaged: true,
    conflicted: Boolean(opts.conflicted),
    additions: 1,
    deletions: 0,
    isBinary: false,
  };
}

function makeSnapshot(
  repoId: string,
  changes: FileChange[],
  untracked: FileChange[] = [],
): RepoStatusSnapshot {
  return {
    repoId,
    repoRoot: `/workspace/${repoId}`,
    repoName: repoId,
    branch: 'main',
    headOid: 'abc1234',
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    isDetached: false,
    changes,
    untracked,
    worktrees: [],
    stashes: [],
    localBranches: [],
    remoteBranches: [],
    operationState: null,
    lastCommit: null,
    totalAdditions: changes.length + untracked.length,
    totalDeletions: 0,
    updatedAt: Date.now(),
  };
}

function createEmitter<T>() {
  const listeners = new Set<(value: T) => void>();
  const event = ((listener: (value: T) => void) => {
    listeners.add(listener);
    return { dispose: () => listeners.delete(listener) };
  }) as unknown as vscode.Event<T>;
  return {
    event,
    fire(value: T) {
      for (const listener of listeners) {
        listener(value);
      }
    },
  };
}

describe('computeActivityBadge', () => {
  it('returns undefined when there are no uncommitted changes', () => {
    expect(computeActivityBadge([])).toBeUndefined();
    expect(computeActivityBadge([makeSnapshot('repo-a', [], [])])).toBeUndefined();
  });

  it('counts tracked and untracked files for a single repository', () => {
    const badge = computeActivityBadge([
      makeSnapshot('repo-a', [makeFile('a.ts'), makeFile('b.ts')], [makeFile('c.ts', { untracked: true })]),
    ]);
    expect(badge).toEqual({
      value: 3,
      tooltip: 'GitSlate: 3 个未提交更改',
    });
  });

  it('includes conflict count in tooltip when conflicts exist', () => {
    const badge = computeActivityBadge([
      makeSnapshot('repo-a', [makeFile('a.ts', { conflicted: true }), makeFile('b.ts')]),
    ]);
    expect(badge).toEqual({
      value: 2,
      tooltip: 'GitSlate: 2 个未提交更改（含 1 个冲突）',
    });
  });

  it('aggregates across multiple dirty repositories while ignoring clean ones', () => {
    const badge = computeActivityBadge([
      makeSnapshot('repo-clean', [], []),
      makeSnapshot('repo-a', [makeFile('a.ts')], [makeFile('u.ts', { untracked: true })]),
      makeSnapshot('repo-b', [makeFile('b.ts', { conflicted: true })]),
    ]);
    expect(badge).toEqual({
      value: 3,
      tooltip: 'GitSlate: 3 个未提交更改（2 个仓库，含 1 个冲突）',
    });
  });
});

describe('ActivityBadgeController', () => {
  let repos: RepoSummary[];
  let snapshots: Map<string, RepoStatusSnapshot>;
  let onDidChangeRepos: ReturnType<typeof createEmitter<void>>;
  let onDidUpdateSnapshot: ReturnType<typeof createEmitter<RepoStatusSnapshot>>;
  let onDidChangeResolved: ReturnType<typeof createEmitter<boolean>>;
  let resolved: boolean;
  let commitViewBadge: vscode.ViewBadge | undefined;
  let commitView: BadgeTargetView;

  beforeEach(() => {
    createdTreeViewId = undefined;
    mockFallbackView = {
      badge: undefined,
      dispose: vi.fn(),
    };
    repos = [{ id: 'repo-a', name: 'repo-a', root: '/workspace/repo-a' }];
    snapshots = new Map();
    onDidChangeRepos = createEmitter<void>();
    onDidUpdateSnapshot = createEmitter<RepoStatusSnapshot>();
    onDidChangeResolved = createEmitter<boolean>();
    resolved = false;
    commitViewBadge = undefined;
    commitView = {
      onDidChangeResolved: onDidChangeResolved.event,
      setBadge(badge) {
        if (!resolved) {
          return false;
        }
        commitViewBadge = badge;
        return true;
      },
    };
  });

  it('shows badge on the hidden TreeView before WebviewView resolves and hands off cleanly once resolved', () => {
    const snap = makeSnapshot('repo-a', [makeFile('a.ts'), makeFile('b.ts')]);
    snapshots.set('repo-a', snap);

    const controller = new ActivityBadgeController(
      {
        getRepos: () => repos,
        getSnapshot: (id) => snapshots.get(id),
        onDidChangeRepos: onDidChangeRepos.event,
        onDidUpdateSnapshot: onDidUpdateSnapshot.event,
      },
      commitView,
    );

    expect(createdTreeViewId).toBe(ACTIVITY_BADGE_VIEW_ID);
    expect(mockFallbackView.badge).toEqual({
      value: 2,
      tooltip: 'GitSlate: 2 个未提交更改',
    });
    expect(commitViewBadge).toBeUndefined();

    // User opens GitSlate sidebar -> WebviewView resolves and takes ownership
    resolved = true;
    onDidChangeResolved.fire(true);
    expect(commitViewBadge).toEqual({
      value: 2,
      tooltip: 'GitSlate: 2 个未提交更改',
    });
    expect(mockFallbackView.badge).toBeUndefined();

    // All changes committed -> badge clears
    const clean = makeSnapshot('repo-a', [], []);
    snapshots.set('repo-a', clean);
    onDidUpdateSnapshot.fire(clean);
    expect(commitViewBadge).toBeUndefined();
    expect(mockFallbackView.badge).toBeUndefined();

    // New change arrives after WebviewView is disposed -> falls back to hidden TreeView
    resolved = false;
    onDidChangeResolved.fire(false);
    const dirtyAgain = makeSnapshot('repo-a', [], [makeFile('new.ts', { untracked: true })]);
    snapshots.set('repo-a', dirtyAgain);
    onDidUpdateSnapshot.fire(dirtyAgain);
    expect(mockFallbackView.badge).toEqual({
      value: 1,
      tooltip: 'GitSlate: 1 个未提交更改',
    });

    controller.dispose();
    expect(mockFallbackView.badge).toBeUndefined();
    expect(mockFallbackView.dispose).toHaveBeenCalledTimes(1);
  });

  it('supports active-only and off activity badge modes', () => {
    repos = [
      { id: 'repo-a', name: 'repo-a', root: '/workspace/repo-a' },
      { id: 'repo-b', name: 'repo-b', root: '/workspace/repo-b' },
    ];
    snapshots.set('repo-a', makeSnapshot('repo-a', [makeFile('a.ts')]));
    snapshots.set('repo-b', makeSnapshot('repo-b', [makeFile('b1.ts'), makeFile('b2.ts')]));

    const onDidChangeActiveRepo = createEmitter<string | null>();
    let activeRepoId: string | null = 'repo-a';
    const target: BadgeTargetView = {
      ...commitView,
      getActiveRepoId: () => activeRepoId,
      onDidChangeActiveRepo: onDidChangeActiveRepo.event,
    };

    const controller = new ActivityBadgeController(
      {
        getRepos: () => repos,
        getSnapshot: (id) => snapshots.get(id),
        onDidChangeRepos: onDidChangeRepos.event,
        onDidUpdateSnapshot: onDidUpdateSnapshot.event,
      },
      target,
      'all',
    );

    expect(mockFallbackView.badge?.value).toBe(3);

    controller.setMode('active');
    expect(mockFallbackView.badge?.value).toBe(1);

    activeRepoId = 'repo-b';
    onDidChangeActiveRepo.fire('repo-b');
    expect(mockFallbackView.badge?.value).toBe(2);

    controller.setMode('off');
    expect(mockFallbackView.badge).toBeUndefined();

    controller.dispose();
  });
});
