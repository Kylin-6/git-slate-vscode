import { expect, it, vi } from 'vitest';
import type { Uri, WebviewView } from 'vscode';
import { InlineBlameController } from '../../src/features/inlineBlame.js';
import { BlameCache } from '../../src/git/blame.js';
import { getFileHistoryPage, getLineHistory } from '../../src/git/inspect.js';
import { runGit } from '../../src/git/runner.js';
import type { CommitWebviewMessage, ExtToCommitWebviewMessage } from '../../src/shared/protocol.js';
import { ChangelistStateManager } from '../../src/state/changelist.js';
import type { RepoStore } from '../../src/state/store.js';
import { CommitViewProvider } from '../../src/views/commitViewProvider.js';

const cursor = { line: 0, character: 0 };
const editor = {
  document: {
    uri: { scheme: 'file', fsPath: '/repo/a.ts' },
    isDirty: true,
    getText: vi.fn(() => 'a\nb\nc\n'),
    lineAt: () => ({ text: 'a', range: { end: { character: 1 } } }),
  },
  selection: { active: cursor, start: cursor, end: cursor, isEmpty: true },
  setDecorations: vi.fn(),
};
const selections: Array<(e: { textEditor: typeof editor }) => void> = [];
const saves: Array<(doc: typeof editor.document) => void> = [];
const disposable = () => ({ dispose() {} });

vi.mock('vscode', () => ({
  EventEmitter: class { fire() {} dispose() {} },
  ThemeIcon: class {},
  ThemeColor: class {},
  Range: class {},
  MarkdownString: class { appendMarkdown() {} },
  DecorationRangeBehavior: {},
  Uri: { joinPath: vi.fn() },
  window: {
    get activeTextEditor() { return editor; },
    createTextEditorDecorationType: () => disposable(),
    onDidChangeActiveTextEditor: () => disposable(),
    onDidChangeTextEditorSelection: (fn: typeof selections[number]) => {
      selections.push(fn);
      return disposable();
    },
  },
  workspace: {
    getConfiguration: () => ({ get: (key: string) => key === 'sidebar.showTimeline' ? false : undefined }),
    onDidChangeConfiguration: () => disposable(),
    onDidSaveTextDocument: (fn: typeof saves[number]) => {
      saves.push(fn);
      return disposable();
    },
  },
}));
vi.mock('../../src/views/webviewHtml.js', () => ({ buildWebviewHtml: () => '' }));
vi.mock('../../src/git/runner.js', () => ({ runGit: vi.fn() }));
vi.mock('../../src/git/inspect.js', async (original) => ({
  ...await original<typeof import('../../src/git/inspect.js')>(),
  getLineHistory: vi.fn(),
  getFileHistoryPage: vi.fn(async () => ({ items: [], hasMore: false })),
}));

it('shares blame, keeps history on save and discards superseded cursor queries', async () => {
  const cache = new BlameCache();
  const repo = { id: 'repo', root: '/repo', name: 'repo' };
  const store = {
    findRepoForPath: () => repo,
    getRepo: () => repo,
    getRepos: () => [repo],
    getSnapshot: vi.fn(),
    onDidHeadChange: disposable,
    onDidChangeRepos: disposable,
    onDidUpdateSnapshot: disposable,
  };
  const messages: ExtToCommitWebviewMessage[] = [];
  let receive!: (msg: CommitWebviewMessage) => void;
  const view = {
    visible: true,
    webview: {
      postMessage: (msg: ExtToCommitWebviewMessage) => messages.push(msg),
      onDidReceiveMessage: (fn: typeof receive) => { receive = fn; },
    },
    onDidDispose: disposable,
    onDidChangeVisibility: disposable,
  };
  vi.mocked(runGit).mockResolvedValue({
    stdout: '0'.repeat(40) + ' 1 1 3\nfilename a.ts\n',
    stderr: '',
    exitCode: 0,
  });
  const move = (line: number) => {
    cursor.line = line;
    for (const fn of selections) fn({ textEditor: editor });
  };

  const sharedStore = store as unknown as RepoStore;
  saves.push((doc) => cache.invalidateFile(doc.uri.fsPath));
  const inline = new InlineBlameController(sharedStore, cache);
  const provider = new CommitViewProvider(
    {} as Uri, sharedStore,
    new ChangelistStateManager({ get: vi.fn(), update: vi.fn(), keys: () => [] }),
    {} as never, cache,
  );
  try {
    provider.resolveWebviewView(view as unknown as WebviewView);
    receive({ type: 'inspectSetActive', active: true });
    move(1);
    move(2);
    await cache.loadFile(repo.root, editor.document.uri.fsPath);
    expect(runGit).toHaveBeenCalledTimes(1);
    expect(editor.document.getText).toHaveBeenCalledTimes(1);
    expect(editor.setDecorations).toHaveBeenCalledTimes(1);
    expect(messages.at(-1)).toMatchObject({ changes: { lineBlame: { lineStart: 3 } } });

    messages.length = 0;
    store.getSnapshot.mockClear();
    move(1);
    move(1);
    expect(store.getSnapshot).not.toHaveBeenCalled();
    expect(editor.setDecorations).toHaveBeenCalledTimes(2);
    expect(messages).toEqual([{
      type: 'inspectPatch',
      changes: { lineBlame: expect.objectContaining({ lineStart: 2 }) },
    }]);

    editor.document.isDirty = false;
    for (const fn of saves) fn(editor.document);
    await cache.loadFile(repo.root, editor.document.uri.fsPath);
    expect(runGit).toHaveBeenCalledTimes(2);
    expect(getFileHistoryPage).toHaveBeenCalledTimes(1);

    // A slow response for an intermediate cursor position must never replace the visible row.
    vi.mocked(getLineHistory).mockResolvedValueOnce([]);
    await provider.showSelectionHistory();
    let finish!: () => void;
    vi.mocked(getLineHistory).mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve([]);
    }));
    move(2);
    messages.length = 0;
    const pending = provider.showSelectionHistory();
    expect(messages).toEqual([{ type: 'inspectPatch', changes: { loadingLineHistory: true } }]);
    receive({ type: 'inspectLoadLineHistory', startLine: 3, endLine: 3 });
    expect(getLineHistory).toHaveBeenCalledTimes(2);
    move(0);
    expect(vi.mocked(getLineHistory).mock.calls[1][4]?.signal?.aborted).toBe(true);
    messages.length = 0;
    receive({ type: 'inspectLoadLineHistory', startLine: 3, endLine: 3 });
    expect(getLineHistory).toHaveBeenCalledTimes(2);
    finish();
    await pending;
    expect(messages).toEqual([]);
    vi.mocked(getLineHistory).mockResolvedValueOnce([]);
    await provider.showSelectionHistory();
    expect(messages.at(-1)).toMatchObject({
      changes: { lineHistoryRange: { start: 1, end: 1 }, loadingLineHistory: false },
    });
  } finally {
    inline.dispose();
    provider.dispose();
  }
});
