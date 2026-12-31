import { expect, it, vi } from 'vitest';
import { commands, type Uri } from 'vscode';
import type { ExtToLogWebviewMessage, GitLogCommitRow, LogWebviewMessage } from '../../src/shared/protocol.js';
import type { RepoStore } from '../../src/state/store.js';
import { getCommitLogPage, type CommitLogPageResult } from '../../src/git/log.js';
import { GitLogPanelManager } from '../../src/views/gitLogPanelManager.js';

const settings = new Map<string, unknown>();
const messages: ExtToLogWebviewMessage[] = [];
let receive: (message: LogWebviewMessage) => void;

vi.mock('vscode', () => ({
  Uri: { joinPath: vi.fn() },
  commands: { executeCommand: vi.fn() },
  ViewColumn: { Active: 1 },
  workspace: {
    onDidChangeConfiguration: () => ({ dispose() {} }),
    getConfiguration: () => ({ get: (key: string) => settings.get(key) }),
  },
  window: {
    createWebviewPanel: () => ({
      active: true,
      reveal: vi.fn(),
      dispose: vi.fn(),
      onDidDispose: vi.fn(),
      webview: {
        onDidReceiveMessage: (listener: typeof receive) => { receive = listener; },
        postMessage: (message: ExtToLogWebviewMessage) => messages.push(message),
      },
    }),
  },
}));
vi.mock('../../src/views/webviewHtml.js', () => ({ buildWebviewHtml: () => '' }));
vi.mock('../../src/git/branch.js', () => ({ getGitRefsSummary: vi.fn(async () => ({})) }));
vi.mock('../../src/git/log.js', () => ({ getCommitLogPage: vi.fn() }));

function createManager(repos: { id: string; name: string; root: string }[]) {
  const listen = () => ({ dispose() {} });
  return new GitLogPanelManager({} as Uri, {
    findRepoForPath: (root: string) => repos.find(r => r.root === root),
    getRepos: () => repos,
    getRepo: (id: string) => repos.find(r => r.id === id),
    getSnapshot: vi.fn(),
    onDidChangeRepos: listen,
    onDidUpdateSnapshot: listen,
    onDidHeadChange: listen,
  } as unknown as RepoStore, {} as never);
}

it('never shows the previous repository or a late page under a new repository name', async () => {
  const repos = ['old', 'new'].map(id => ({ id, name: id, root: '/' + id }));
  const manager = createManager(repos);
  const page = (hash: string): CommitLogPageResult => ({
    commits: [{ hash } as GitLogCommitRow], hasMore: true, totalCount: null,
  });
  let finish!: () => void;
  vi.mocked(getCommitLogPage)
    .mockResolvedValueOnce(page('old'))
    .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(page('late')); }))
    .mockResolvedValueOnce(page('new'));
  try {
    await manager.open();
    receive({ type: 'loadMore' });
    messages.length = 0;
    receive({ type: 'selectRepo', repoId: 'new' });
    await vi.waitFor(() => expect(messages.at(-1)).toMatchObject({
      state: { commits: [{ hash: 'new' }], loading: false },
    }));
    finish();
    await new Promise(resolve => setImmediate(resolve));
    expect(messages[0]).toMatchObject({ state: { commits: [], activeRepoId: 'new', loadingMore: false } });
    expect(messages.at(-1)).toMatchObject({ state: { commits: [{ hash: 'new' }] } });
  } finally {
    manager.dispose();
  }
});

it('opens recovery for the log repository and ignores actions from a stale view', async () => {
  const repos = ['sidebar', 'log'].map(id => ({ id, name: id, root: '/' + id }));
  const manager = createManager(repos);
  vi.mocked(getCommitLogPage).mockResolvedValue({ commits: [], hasMore: false, totalCount: 0 });
  try {
    await manager.open({ repoRoot: '/log' });
    expect(manager.getFocusedRepoId()).toBe('log');
    receive({ type: 'recoverHistory', repoId: 'sidebar' });
    expect(commands.executeCommand).not.toHaveBeenCalled();
    receive({ type: 'recoverHistory', repoId: 'log' });
    expect(commands.executeCommand).toHaveBeenCalledWith('gitslate.recoverHistory', 'log');
    await new Promise(resolve => setImmediate(resolve));
  } finally {
    manager.dispose();
  }
});

it('applies log defaults and skips counting in large repository mode on both pages', async () => {
  settings.set('log.excludedBranches', ['legacy', 'refs/remotes/origin/dev']);
  settings.set('graph.pinnedBranches', ['trunk']);
  settings.set('log.foldLinearHistory', true);
  settings.set('log.columns', ['hash']);
  settings.set('log.rowHeight', 30);
  settings.set('performance.largeRepository', true);
  const manager = createManager([{ id: 'r', name: 'r', root: '/repo' }]);
  vi.mocked(getCommitLogPage).mockResolvedValue({
    commits: [{ hash: 'abc' } as GitLogCommitRow], hasMore: true, totalCount: null,
  });
  try {
    await manager.open();
    expect(messages.at(-1)).toMatchObject({ state: { columns: ['hash'], rowHeight: 30, foldLinearHistory: true } });
    const filter = expect.objectContaining({ excludedRefs: ['refs/heads/legacy', 'refs/remotes/origin/dev'] });
    for (const limit of [100, 101]) {
      if (limit === 101) receive({ type: 'loadMore' });
      expect(getCommitLogPage).toHaveBeenLastCalledWith('/repo', filter, expect.objectContaining({
        limit, includeTotalCount: false, pinnedBranches: ['trunk'],
        ...(limit === 101 ? { previous: [{ hash: 'abc' }] } : {}),
      }));
    }
    await new Promise(resolve => setImmediate(resolve));
  } finally {
    manager.dispose();
    settings.clear();
  }
});
