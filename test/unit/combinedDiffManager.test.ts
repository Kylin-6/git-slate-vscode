import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Uri } from 'vscode';
import type { DiffWebviewMessage, ExtToDiffWebviewMessage } from '../../src/shared/protocol.js';
import type { RepoStore } from '../../src/state/store.js';
import { CombinedDiffManager } from '../../src/views/combinedDiffManager.js';
import { getCommitCombinedDiff, getWorkingCombinedDiff, parseUnifiedDiff } from '../../src/git/diff.js';

let receive: (msg: DiffWebviewMessage) => void;
let configuration: (e: { affectsConfiguration: (key: string) => boolean }) => void;
const config = new Map<string, unknown>();
let snapshot: (event: { repoRoot: string }) => void;
const messages: ExtToDiffWebviewMessage[] = [];

vi.mock('vscode', () => ({
  Uri: { joinPath: vi.fn() },
  ViewColumn: { Active: 1 },
  workspace: {
    onDidChangeConfiguration: (listener: typeof configuration) => { configuration = listener; },
    getConfiguration: () => ({ get: (key: string) => config.get(key) }),
  },
  window: {
    onDidChangeActiveColorTheme: vi.fn(),
    createWebviewPanel: () => ({
      visible: true,
      reveal: vi.fn(),
      onDidDispose: vi.fn(),
      webview: {
        onDidReceiveMessage: (listener: typeof receive) => { receive = listener; },
        postMessage: (msg: ExtToDiffWebviewMessage) => messages.push(msg),
      },
    }),
  },
}));
vi.mock('../../src/views/webviewHtml.js', () => ({ buildWebviewHtml: () => '' }));
vi.mock('../../src/features/themeTokens.js', () => ({ resolveActiveSyntaxThemeVars: () => ({}) }));
vi.mock('../../src/git/operations.js', () => ({ stagePaths: vi.fn() }));
vi.mock('../../src/git/diff.js', async (original) => ({
  ...await original<typeof import('../../src/git/diff.js')>(),
  getWorkingCombinedDiff: vi.fn(),
  getCommitCombinedDiff: vi.fn(),
}));

const payload = {
  mode: 'working' as const, repoRoot: '/repo', title: 'Diff', subtitle: '',
  defaultLayout: 'unified' as const, totalAdditions: 2002, totalDeletions: 0,
  files: parseUnifiedDiff(
    'diff --git a/big b/big\n@@ -0,0 +1,2001 @@\n' + '+line\n'.repeat(2001) +
    'diff --git a/small b/small\n@@ -0,0 +1 @@\n+small\n',
    false,
  ),
};

describe('combined diff webview', () => {
  let manager: CombinedDiffManager;
  beforeEach(() => {
    config.clear();
    messages.length = 0;
    vi.mocked(getWorkingCombinedDiff).mockReset().mockResolvedValue(payload);
    manager = new CombinedDiffManager({} as Uri, {
      onDidUpdateSnapshot: (listener: typeof snapshot) => { snapshot = listener; },
      findRepoForPath: () => ({ id: 'repo' }),
      getSnapshot: () => undefined,
      refreshRepo: async () => {
        const next = { repoRoot: '/repo' };
        snapshot(next);
        return next;
      },
    } as unknown as RepoStore);
  });

  it('keeps the in-flight read on ready and uses the latest requested focus', async () => {
    const loading = manager.openWorkingDiff('/repo');
    receive({ type: 'ready' });
    await manager.openWorkingDiff('/repo', { focusPath: 'small' });
    await loading;
    expect(getWorkingCombinedDiff).toHaveBeenCalledTimes(1);
    expect(messages.filter((msg) => msg.type === 'payload')).toMatchObject([
      { payload: { focusPath: 'small' } },
    ]);
  });

  it('updates display preferences without re-reading the diff and refreshes it for context changes', async () => {
    await manager.openWorkingDiff('/repo');
    receive({ type: 'ready' });
    expect(messages).toContainEqual({ type: 'diffDisplay', wrapLines: true, wordHighlight: true });
    config.set('diff.wordHighlight', false);
    configuration({ affectsConfiguration: key => key === 'gitslate.diff.wordHighlight' });
    expect(messages.at(-1)).toMatchObject({ type: 'diffDisplay', wordHighlight: false });
    expect(getWorkingCombinedDiff).toHaveBeenCalledTimes(1);
    config.set('diff.contextLines', 12);
    configuration({ affectsConfiguration: key => key === 'gitslate.diff.contextLines' });
    expect(getWorkingCombinedDiff).toHaveBeenLastCalledWith('/repo', expect.objectContaining({ contextLines: 12 }));
    await new Promise(resolve => setImmediate(resolve));
  });

  it('replays a completed read, defers other hunks and ignores old revisions after staging', async () => {
    await manager.openWorkingDiff('/repo', { focusPath: 'small' });
    expect(messages).toHaveLength(0);
    receive({ type: 'ready' });
    const initial = messages.find((msg) => msg.type === 'payload')!.payload;
    expect(initial.files[1].hunks).toHaveLength(1);
    expect(initial.files[0].hunks).toHaveLength(0);
    await manager.openWorkingDiff('/repo', { focusPath: 'big' });
    expect(messages).toContainEqual({ type: 'focusFile', path: 'big' });
    const request = { type: 'loadFile' as const, revision: initial.files[0].deferred!.revision, index: 0 };
    receive(request);
    expect(messages.at(-1)).toMatchObject({ type: 'file', file: payload.files[0] });
    expect(getWorkingCombinedDiff).toHaveBeenCalledTimes(1);

    receive({ type: 'stageFile', filePath: 'small', staged: false });
    await vi.waitFor(() => expect(messages.filter((msg) => msg.type === 'payload')).toHaveLength(2));
    expect(getWorkingCombinedDiff).toHaveBeenCalledTimes(2);
    receive(request);
    expect(messages.filter((msg) => msg.type === 'file')).toHaveLength(1);
  });

  it('shows a clear branch/history notice instead of raw FS error when opening a missing file in commit diff', async () => {
    vi.mocked(getCommitCombinedDiff).mockResolvedValueOnce({
      mode: 'commit',
      repoRoot: '/nonexistent-repo-path-gitslate-test',
      title: 'Commit abc1234',
      subtitle: 'past branch commit',
      commitHash: 'abc1234',
      defaultLayout: 'unified',
      totalAdditions: 1,
      totalDeletions: 0,
      files: parseUnifiedDiff('diff --git a/Tools/build.lua b/Tools/build.lua\n@@ -0,0 +1 @@\n+print(1)\n', false),
    });

    await manager.openCommitDiff('/nonexistent-repo-path-gitslate-test', 'abc1234');
    receive({ type: 'ready' });
    receive({ type: 'openFileAtLine', path: 'Tools/build.lua', line: 1 });

    await vi.waitFor(() => {
      expect(messages.some((msg) => msg.type === 'toast')).toBe(true);
    });
    const toast = messages.find((msg) => msg.type === 'toast');
    expect(toast).toMatchObject({
      type: 'toast',
      level: 'info',
    });
    expect((toast as { text: string }).text).toContain('Tools/build.lua');
    expect((toast as { text: string }).text).toContain('其他分支或历史提交');
    expect((toast as { text: string }).text).not.toContain('cannot open file://');
  });
});
