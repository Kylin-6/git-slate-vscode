import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';
import type { RepoStore } from '../state/store.js';
import type { BlameCache, BlameLineInfo } from '../git/blame.js';
import { formatDetailRelativeTime } from '../git/timeFormat.js';
import type { CommitViewProvider } from '../views/commitViewProvider.js';
import type { EditorFile } from './revisions.js';

const kinds = new Set([
  vscode.SymbolKind.Class, vscode.SymbolKind.Struct, vscode.SymbolKind.Method,
  vscode.SymbolKind.Function, vscode.SymbolKind.Constructor, vscode.SymbolKind.Interface,
]);

function summarizeBlock(map: Map<number, BlameLineInfo>, range: vscode.Range) {
  const authors = new Map<string, number>();
  let latest: BlameLineInfo | undefined;
  for (let i = range.start.line + 1; i <= range.end.line + 1; i++) {
    const info = map.get(i);
    if (!info || info.isUncommitted) continue;
    authors.set(info.author, (authors.get(info.author) ?? 0) + 1);
    if (!latest || info.authorTime > latest.authorTime) latest = info;
  }
  return { latest, authors };
}

export class GitCodeLens implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.changed.event;
  private readonly listeners: vscode.Disposable[];

  constructor(private readonly store: RepoStore, private readonly cache: BlameCache) {
    this.listeners = [
      store.onDidHeadChange(() => this.changed.fire()),
      store.onDidChangeRepos(() => this.changed.fire()),
      vscode.workspace.onDidSaveTextDocument(() => this.changed.fire()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('gitslate.codeLens.enabled')) this.changed.fire();
      }),
    ];
  }

  async provideCodeLenses(doc: vscode.TextDocument, token: vscode.CancellationToken): Promise<vscode.CodeLens[]> {
    if (!vscode.workspace.getConfiguration('gitslate').get('codeLens.enabled')) return [];
    const repo = this.store.findRepoForPath(doc.uri.fsPath);
    if (!repo) return [];
    const symbols = await vscode.commands.executeCommand<Array<vscode.DocumentSymbol | vscode.SymbolInformation>>(
      'vscode.executeDocumentSymbolProvider', doc.uri,
    );
    if (!symbols?.length || token.isCancellationRequested) return [];
    const map = await this.cache.loadFile(repo.root, doc.uri.fsPath, doc.isDirty ? () => doc.getText() : undefined);
    if (token.isCancellationRequested) return [];
    const result: vscode.CodeLens[] = [];
    const shown = new Set<number>();
    const visit = (symbol: vscode.DocumentSymbol | vscode.SymbolInformation) => {
      const range = 'location' in symbol ? symbol.location.range : symbol.range;
      if (kinds.has(symbol.kind) && !shown.has(range.start.line)) {
        const { latest, authors } = summarizeBlock(map, range);
        if (latest) {
          shown.add(range.start.line);
          const label = tr('{0} · {1} · {2} 位贡献者', latest.author, formatDetailRelativeTime(latest.authorTime), authors.size);
          result.push(new vscode.CodeLens(new vscode.Range(range.start, range.start), {
            title: label, tooltip: tr('查看选区历史、贡献者和提交差异'),
            command: 'gitslate.inspectSymbol', arguments: [doc.uri, range, symbol.name],
          }));
        }
      }
      if ('children' in symbol) symbol.children.forEach(visit);
    };
    symbols.forEach(visit);
    return result;
  }

  dispose(): void {
    this.changed.dispose();
    this.listeners.forEach((listener) => listener.dispose());
  }
}

export async function inspectSymbol(
  file: EditorFile, range: vscode.Range, name: string, cache: BlameCache, view: CommitViewProvider,
): Promise<void> {
  const editor = file.editor;
  const map = cache.getCachedFile(editor.document.uri.fsPath);
  if (!map) return;
  const { latest, authors } = summarizeBlock(map, range);
  if (!latest) return;
  const choice = await vscode.window.showQuickPick([
    { label: tr('$(history) 追踪选区历史'), action: 'history' },
    { label: tr('$(diff) 查看最近修改'), description: latest.summary, action: 'diff' },
    { label: tr('$(git-commit) 在日志中定位'), description: latest.shortHash, action: 'log' },
    { label: tr('$(organization) 查看贡献者'), description: tr('{0} 人', authors.size), action: 'authors' },
  ], { placeHolder: name });
  if (!choice) return;
  if (choice.action === 'authors') {
    await vscode.window.showQuickPick([...authors].sort((a, b) => b[1] - a[1])
      .map(([author, count]) => ({ label: author, description: tr('{0} 行', count) })), { placeHolder: name });
  } else if (choice.action === 'history') {
    if (vscode.window.activeTextEditor !== editor) return;
    editor.selection = new vscode.Selection(range.start, range.end);
    await view.revealInspectTab();
    await view.showSelectionHistory();
  } else {
    await vscode.commands.executeCommand(choice.action === 'diff' ? 'gitslate.openCommitDiff' : 'gitslate.openGitLog',
      { repoRoot: file.root, hash: latest.hash, focusPath: file.rel });
  }
}
