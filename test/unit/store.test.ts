import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  class MockEventEmitter<T> {
    private listeners = new Set<(value: T) => void>();
    readonly event = (listener: (value: T) => void) => {
      this.listeners.add(listener);
      return { dispose: () => this.listeners.delete(listener) };
    };
    fire(value: T): void {
      for (const listener of this.listeners) {
        listener(value);
      }
    }
    dispose(): void {
      this.listeners.clear();
    }
  }

  class MockRelativePattern {
    constructor(
      public readonly baseUri: { fsPath: string },
      public readonly pattern: string,
    ) {}
  }

  interface MockFileWatcher {
    base: string;
    pattern: string;
    fireChange: (fsPath: string) => void;
    fireCreate: (fsPath: string) => void;
    fireDelete: (fsPath: string) => void;
    dispose: ReturnType<typeof vi.fn>;
  }

  const createdWatchers: MockFileWatcher[] = [];
  const mockFolders: Array<{ uri: { fsPath: string } }> = [];

  return {
    MockEventEmitter,
    MockRelativePattern,
    createdWatchers,
    mockFolders,
    lstatMock: vi.fn(),
    discoverMock: vi.fn(),
    hasNonIgnoredMock: vi.fn(),
    getRepoStatusMock: vi.fn(),
    listBranchesMock: vi.fn(),
    listWorktreesMock: vi.fn(),
    getLastCommitMock: vi.fn(),
    listStashesMock: vi.fn(),
    detectRepoOperationMock: vi.fn(),
  };
});

vi.mock('vscode', () => ({
  EventEmitter: hoisted.MockEventEmitter,
  RelativePattern: hoisted.MockRelativePattern,
  Uri: {
    file: (fsPath: string) => ({ fsPath }),
  },
  workspace: {
    get workspaceFolders() {
      return hoisted.mockFolders;
    },
    onDidChangeWorkspaceFolders: vi.fn(() => ({ dispose: vi.fn() })),
    onDidSaveTextDocument: vi.fn(() => ({ dispose: vi.fn() })),
    onDidCreateFiles: vi.fn(() => ({ dispose: vi.fn() })),
    onDidDeleteFiles: vi.fn(() => ({ dispose: vi.fn() })),
    onDidRenameFiles: vi.fn(() => ({ dispose: vi.fn() })),
    createFileSystemWatcher: vi.fn((relPattern: InstanceType<typeof hoisted.MockRelativePattern>) => {
      const changeEmitter = new hoisted.MockEventEmitter<{ fsPath: string }>();
      const createEmitter = new hoisted.MockEventEmitter<{ fsPath: string }>();
      const deleteEmitter = new hoisted.MockEventEmitter<{ fsPath: string }>();
      const watcher = {
        base: relPattern.baseUri.fsPath,
        pattern: relPattern.pattern,
        fireChange: (fsPath: string) => changeEmitter.fire({ fsPath }),
        fireCreate: (fsPath: string) => createEmitter.fire({ fsPath }),
        fireDelete: (fsPath: string) => deleteEmitter.fire({ fsPath }),
        dispose: vi.fn(),
      };
      hoisted.createdWatchers.push(watcher);
      return {
        onDidChange: changeEmitter.event,
        onDidCreate: createEmitter.event,
        onDidDelete: deleteEmitter.event,
        dispose: watcher.dispose,
      };
    }),
  },
  window: {
    onDidChangeWindowState: vi.fn(() => ({ dispose: vi.fn() })),
  },
}));

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  return {
    ...actual,
    promises: { ...actual.promises, lstat: hoisted.lstatMock },
    existsSync: vi.fn((p: string) => p.endsWith(`${path.sep}refs`)),
    watch: vi.fn(() => ({ on: vi.fn(), close: vi.fn() })),
  };
});

vi.mock('../../src/git/repoDiscovery.js', () => ({
  discoverReposInFolders: (...args: unknown[]) => hoisted.discoverMock(...args),
}));
vi.mock('../../src/git/ignore.js', async (original) => {
  const actual = await original<typeof import('../../src/git/ignore.js')>();
  return {
    ...actual,
    hasNonIgnoredPaths: (...args: unknown[]) => hoisted.hasNonIgnoredMock(...args),
  };
});
vi.mock('../../src/git/status.js', () => ({
  getRepoStatus: (...args: unknown[]) => hoisted.getRepoStatusMock(...args),
}));
vi.mock('../../src/git/branch.js', () => ({
  listBranches: (...args: unknown[]) => hoisted.listBranchesMock(...args),
}));
vi.mock('../../src/git/worktree.js', () => ({
  listWorktrees: (...args: unknown[]) => hoisted.listWorktreesMock(...args),
}));
vi.mock('../../src/git/operations.js', () => ({
  getLastCommit: (...args: unknown[]) => hoisted.getLastCommitMock(...args),
  listStashes: (...args: unknown[]) => hoisted.listStashesMock(...args),
}));
vi.mock('../../src/git/conflict.js', () => ({
  detectRepoOperation: (...args: unknown[]) => hoisted.detectRepoOperationMock(...args),
}));

import { RepoStore } from '../../src/state/store.js';

const REPO_ROOT = path.resolve('/workspace/demo');

function makeStatus(count: number) {
  return {
    branch: {
      headOid: 'abc1234',
      branch: 'feat/demo',
      isDetached: false,
      upstream: 'origin/feat/demo',
      ahead: 0,
      behind: 0,
    },
    changes: Array.from({ length: count }, (_, idx) => ({
      path: `src/file${idx}.ts`,
      indexStatus: '.',
      workTreeStatus: 'M',
      status: 'M' as const,
      untracked: false,
      staged: false,
      unstaged: true,
      conflicted: false,
      additions: 1,
      deletions: 0,
      isBinary: false,
    })),
    untracked: [],
    totalAdditions: count,
    totalDeletions: 0,
  };
}

describe('RepoStore real-time watching and refresh coalescing', () => {
  let store: RepoStore;

  beforeEach(() => {
    vi.useFakeTimers();
    hoisted.createdWatchers.length = 0;
    hoisted.mockFolders.length = 0;
    hoisted.mockFolders.push({ uri: { fsPath: REPO_ROOT } });

    hoisted.lstatMock.mockReset().mockRejectedValue(new Error('ENOENT'));
    hoisted.discoverMock.mockReset().mockResolvedValue([
      {
        id: REPO_ROOT,
        name: 'demo',
        root: REPO_ROOT,
        gitDir: path.join(REPO_ROOT, '.git'),
        gitCommonDir: path.join(REPO_ROOT, '.git'),
      },
    ]);
    hoisted.hasNonIgnoredMock.mockReset().mockResolvedValue(true);
    hoisted.getRepoStatusMock.mockReset().mockResolvedValue(makeStatus(1));
    hoisted.listBranchesMock.mockReset().mockResolvedValue({ localBranches: [], remoteBranches: [] });
    hoisted.listWorktreesMock.mockReset().mockResolvedValue([]);
    hoisted.getLastCommitMock.mockReset().mockResolvedValue(null);
    hoisted.listStashesMock.mockReset().mockResolvedValue([]);
    hoisted.detectRepoOperationMock.mockReset().mockResolvedValue(null);

    store = new RepoStore();
  });

  afterEach(() => {
    store.dispose();
    vi.useRealTimers();
  });

  it('refreshes immediately on working-tree changes for non-ignored files and skips ignored batches', async () => {
    await store.discover();
    const worktreeWatcher = hoisted.createdWatchers.find((w) => w.base === REPO_ROOT);
    expect(worktreeWatcher).toBeDefined();

    // Ignored build output should not trigger refreshRepo
    hoisted.hasNonIgnoredMock.mockResolvedValueOnce(false);
    worktreeWatcher!.fireCreate(path.join(REPO_ROOT, 'build', 'app.o'));
    await vi.advanceTimersByTimeAsync(250);
    expect(hoisted.hasNonIgnoredMock).toHaveBeenCalledWith(REPO_ROOT, ['build/app.o']);
    expect(hoisted.getRepoStatusMock).not.toHaveBeenCalled();

    // Real source edit should trigger refreshRepo automatically
    hoisted.hasNonIgnoredMock.mockResolvedValueOnce(true);
    worktreeWatcher!.fireChange(path.join(REPO_ROOT, 'src', 'file0.ts'));
    await vi.advanceTimersByTimeAsync(250);
    expect(hoisted.getRepoStatusMock).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot(REPO_ROOT)?.changes).toHaveLength(1);
  });

  it('shows submodules only while .gitmodules is a regular file', async () => {
    await store.discover();
    hoisted.lstatMock.mockResolvedValueOnce({ isFile: () => true });
    expect((await store.refreshRepo(REPO_ROOT))?.hasSubmodules).toBe(true);
    expect(hoisted.lstatMock).toHaveBeenCalledWith(path.join(REPO_ROOT, '.gitmodules'));

    hoisted.lstatMock.mockResolvedValueOnce({ isFile: () => false });
    expect((await store.refreshRepo(REPO_ROOT))?.hasSubmodules).toBe(false);
    expect((await store.refreshRepo(REPO_ROOT))?.hasSubmodules).toBe(false);
  });

  it('watches nested git refs recursively while ignoring .lock files', async () => {
    await store.discover();
    const refsWatcher = hoisted.createdWatchers.find(
      (w) => w.base === path.join(REPO_ROOT, '.git', 'refs'),
    );
    expect(refsWatcher).toBeDefined();

    refsWatcher!.fireChange(path.join(REPO_ROOT, '.git', 'refs', 'heads', 'feat', 'demo.lock'));
    await vi.advanceTimersByTimeAsync(200);
    expect(hoisted.getRepoStatusMock).not.toHaveBeenCalled();

    refsWatcher!.fireChange(path.join(REPO_ROOT, '.git', 'refs', 'heads', 'feat', 'demo'));
    await vi.advanceTimersByTimeAsync(200);
    expect(hoisted.getRepoStatusMock).toHaveBeenCalledTimes(1);
  });

  it('coalesces concurrent refreshes into one trailing refresh without aborting in-flight work', async () => {
    await store.discover();

    let resolveFirst!: (value: ReturnType<typeof makeStatus>) => void;
    const firstPromise = new Promise<ReturnType<typeof makeStatus>>((resolve) => {
      resolveFirst = resolve;
    });

    hoisted.getRepoStatusMock
      .mockImplementationOnce(() => firstPromise)
      .mockResolvedValueOnce(makeStatus(2));

    const emittedCounts: number[] = [];
    store.onDidUpdateSnapshot((snap) => emittedCounts.push(snap.changes.length));

    const p1 = store.refreshRepo(REPO_ROOT);
    const p2 = store.refreshRepo(REPO_ROOT);
    const p3 = store.refreshRepo(REPO_ROOT);

    // First refresh finishes without being aborted, then one coalesced trailing refresh runs
    resolveFirst(makeStatus(1));
    const [s1, s2, s3] = await Promise.all([p1, p2, p3]);

    expect(hoisted.getRepoStatusMock).toHaveBeenCalledTimes(2);
    expect(s1?.changes).toHaveLength(1);
    expect(s2?.changes).toHaveLength(2);
    expect(s3?.changes).toHaveLength(2);
    expect(emittedCounts).toEqual([1, 2]);
  });
});
