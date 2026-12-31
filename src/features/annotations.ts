import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';
import type { BlameCache, BlameLineInfo } from '../git/blame.js';
import type { RepoStore } from '../state/store.js';
import { formatDetailRelativeTime } from '../git/timeFormat.js';
import type { EditorFile } from './revisions.js';

export type AnnotationMode = 'blame' | 'age' | 'author' | 'commit';
const ageColors = ['#ef5350', '#f49842', '#d3b348', '#5299dd', '#9575cd', '#888888'];
const groupColors = ['#62b5ef', '#ce9178', '#4ec9b0', '#da79b0', '#cfba59', '#8394ee', '#73ba70', '#bd8bf1'];

function color(info: BlameLineInfo, mode: AnnotationMode, now: number): string {
  if (info.isUncommitted) return '#a4a4a4';
  if (mode === 'age') {
    const age = (now - info.authorTime) / 86400;
    return ageColors[[1, 7, 30, 180, 365, Infinity].findIndex((limit) => age < limit)];
  }
  let value = 0;
  for (const char of mode === 'author' ? info.authorMail || info.author : info.hash) {
    value = (31 * value + char.charCodeAt(0)) | 0;
  }
  return groupColors[value & 7];
}

export class FileAnnotations implements vscode.Disposable {
  private readonly stripe = vscode.window.createTextEditorDecorationType({ isWholeLine: true });
  private readonly highlight = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: new vscode.ThemeColor('editor.rangeHighlightBackground'),
  });
  private readonly listeners: vscode.Disposable[];
  private file?: EditorFile;
  private mode?: AnnotationMode;
  private request = 0;
  private frame?: ReturnType<typeof setTimeout>;

  constructor(store: RepoStore, private readonly cache: BlameCache) {
    this.listeners = [
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (this.file && this.file.editor !== editor) this.clear();
      }),
      vscode.window.onDidChangeTextEditorVisibleRanges((e) => {
        if (this.file?.editor === e.textEditor) this.schedule();
      }),
      vscode.window.onDidChangeTextEditorSelection((e) => {
        if (this.file?.editor === e.textEditor) this.schedule();
      }),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (this.file?.editor.document === doc) this.schedule();
      }),
      store.onDidHeadChange((root) => {
        if (this.file?.root === root) this.schedule();
      }),
    ];
  }

  toggle(file: EditorFile, mode: AnnotationMode): void {
    if (this.mode === mode && this.file?.editor === file.editor) return this.clear();
    this.file = file;
    this.mode = mode;
    void vscode.commands.executeCommand('setContext', 'gitslate.annotating', true);
    this.schedule();
  }

  private schedule(): void {
    if (this.frame) return;
    this.frame = setTimeout(() => {
      this.frame = undefined;
      void this.paint();
    }, 16);
  }

  private async paint(): Promise<void> {
    const file = this.file;
    if (!file) return;
    const { editor, root } = file;
    const doc = editor.document;
    const request = ++this.request;
    const map = await this.cache.loadFile(root, doc.uri.fsPath, doc.isDirty ? () => doc.getText() : undefined);
    const mode = this.mode;
    if (request !== this.request || this.file !== file || !mode || map !== this.cache.getCachedFile(doc.uri.fsPath)) return;
    const marked: vscode.DecorationOptions[] = [];
    const selected: vscode.Range[] = [];
    const focus = map.get(editor.selection.active.line + 1);
    const now = Date.now() / 1000;
    for (const visible of editor.visibleRanges) {
      let last: BlameLineInfo | undefined;
      for (let i = visible.start.line; i <= visible.end.line && i < doc.lineCount; i++) {
        const info = map.get(i + 1);
        if (!info) continue;
        const range = editor.document.lineAt(i).range;
        const date = info.isUncommitted ? tr('未提交') : formatDetailRelativeTime(info.authorTime);
        const label = `${info.author} · ${date}`;
        const before = {
          contentText: mode === 'blame' && last !== info ? '▎ ' + label.slice(0, 24) : '▎',
          width: mode === 'blame' ? '26ch' : '1ch',
          color: color(info, mode, now),
          textDecoration: 'none; overflow: hidden; white-space: pre;',
        };
        const hoverMessage = new vscode.MarkdownString();
        hoverMessage.appendText(`${label} · ${info.shortHash}\n${info.summary}`);
        marked.push({ range, renderOptions: { before }, hoverMessage });
        if (info === focus) selected.push(range);
        last = info;
      }
    }
    editor.setDecorations(this.stripe, marked);
    editor.setDecorations(this.highlight, selected);
  }

  clear(): void {
    this.file?.editor.setDecorations(this.stripe, []);
    this.file?.editor.setDecorations(this.highlight, []);
    this.file = undefined;
    this.mode = undefined;
    void vscode.commands.executeCommand('setContext', 'gitslate.annotating', false);
  }

  dispose(): void {
    clearTimeout(this.frame);
    this.file = undefined;
    this.stripe.dispose();
    this.highlight.dispose();
    this.listeners.forEach((item) => item.dispose());
  }
}
