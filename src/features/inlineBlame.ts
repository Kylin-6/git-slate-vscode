import * as vscode from 'vscode';
import { BlameCache, type BlameLineInfo } from '../git/blame.js';
import { pathsEqual } from '../git/pathUtils.js';
import {
  formatBlameChineseDate,
  formatBlameIsoDate,
  formatDetailRelativeTime,
  formatRelativeChineseTime,
} from '../git/timeFormat.js';
import { sanitizeSettingValue, type BlameDateFormat } from '../shared/settings.js';
import type { RepoStore } from '../state/store.js';

export class InlineBlameController implements vscode.Disposable {
  private readonly cache = new BlameCache();
  private readonly decorationType: vscode.TextEditorDecorationType;
  private readonly disposables: vscode.Disposable[] = [];
  private enabled: boolean;
  private dateFormat: BlameDateFormat;
  private maxSummaryLength: number;

  constructor(private readonly store: RepoStore) {
    const cfg = vscode.workspace.getConfiguration('gitslate');
    this.enabled = cfg.get<boolean>('inlineBlame.enabled', true);
    this.dateFormat = sanitizeSettingValue('inlineBlame.dateFormat', cfg.get('inlineBlame.dateFormat'));
    this.maxSummaryLength = sanitizeSettingValue(
      'inlineBlame.maxSummaryLength',
      cfg.get('inlineBlame.maxSummaryLength'),
    );

    this.decorationType = vscode.window.createTextEditorDecorationType({
      after: {
        margin: '0 0 0 2.5em',
        color: new vscode.ThemeColor('editorCodeLens.foreground'),
        fontStyle: 'normal',
      },
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedOpen,
    });

    this.disposables.push(
      vscode.window.onDidChangeTextEditorSelection((e) => {
        if (e.textEditor === vscode.window.activeTextEditor) {
          this.updateEditor(e.textEditor);
        }
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor) {
          this.updateEditor(editor);
        }
      }),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (doc.uri.scheme === 'file') {
          this.cache.invalidateFile(doc.uri.fsPath);
          const editor = vscode.window.activeTextEditor;
          if (editor && pathsEqual(editor.document.uri.fsPath, doc.uri.fsPath)) {
            this.updateEditor(editor);
          }
        }
      }),
      this.store.onDidChangeRepos(() => {
        this.refreshActive();
      }),
      this.store.onDidHeadChange((repoRoot) => {
        this.cache.invalidateRepo(repoRoot);
        const editor = vscode.window.activeTextEditor;
        if (editor) {
          this.updateEditor(editor);
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (
          e.affectsConfiguration('gitslate.inlineBlame.enabled') ||
          e.affectsConfiguration('gitslate.inlineBlame.dateFormat') ||
          e.affectsConfiguration('gitslate.inlineBlame.maxSummaryLength')
        ) {
          const nextCfg = vscode.workspace.getConfiguration('gitslate');
          this.enabled = nextCfg.get<boolean>('inlineBlame.enabled', true);
          this.dateFormat = sanitizeSettingValue(
            'inlineBlame.dateFormat',
            nextCfg.get('inlineBlame.dateFormat'),
          );
          this.maxSummaryLength = sanitizeSettingValue(
            'inlineBlame.maxSummaryLength',
            nextCfg.get('inlineBlame.maxSummaryLength'),
          );
          this.refreshActive();
        }
      }),
    );

    this.refreshActive();
  }

  toggle(): void {
    this.enabled = !this.enabled;
    void vscode.workspace
      .getConfiguration('gitslate')
      .update('inlineBlame.enabled', this.enabled, vscode.ConfigurationTarget.Global);
    this.refreshActive();
  }

  refreshActive(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return;
    }
    if (!this.enabled) {
      editor.setDecorations(this.decorationType, []);
      return;
    }
    this.updateEditor(editor);
  }

  private updateEditor(editor: vscode.TextEditor): void {
    if (!this.enabled || editor.document.uri.scheme !== 'file') {
      editor.setDecorations(this.decorationType, []);
      return;
    }

    const filePath = editor.document.uri.fsPath;
    const repo = this.store.findRepoForPath(filePath);
    if (!repo) {
      editor.setDecorations(this.decorationType, []);
      return;
    }

    const lineZeroBased = editor.selection.active.line;
    const lineOneBased = lineZeroBased + 1;

    // Fast path: 0ms O(1) cache lookup
    if (this.cache.hasFile(filePath)) {
      const info = this.cache.getCachedLine(filePath, lineOneBased);
      this.applyDecoration(editor, lineZeroBased, repo.root, info);
      return;
    }

    // Async load file blame into cache, then render if still on this file
    const contents = editor.document.isDirty ? editor.document.getText() : undefined;
    void this.cache.loadFile(repo.root, filePath, contents).then(() => {
      if (vscode.window.activeTextEditor !== editor) {
        return;
      }
      const currentLine = editor.selection.active.line;
      const info = this.cache.getCachedLine(filePath, currentLine + 1);
      this.applyDecoration(editor, currentLine, repo.root, info);
    });
  }

  private applyDecoration(
    editor: vscode.TextEditor,
    lineZeroBased: number,
    repoRoot: string,
    info: BlameLineInfo | undefined,
  ): void {
    if (!info) {
      editor.setDecorations(this.decorationType, []);
      return;
    }

    const lineText = editor.document.lineAt(lineZeroBased);
    const range = new vscode.Range(lineZeroBased, lineText.range.end.character, lineZeroBased, lineText.range.end.character);

    const formattedDate =
      this.dateFormat === 'iso'
        ? formatBlameIsoDate(info.authorTime)
        : this.dateFormat === 'relative'
          ? formatDetailRelativeTime(info.authorTime)
          : formatBlameChineseDate(info.authorTime);

    const contentText = info.isUncommitted
      ? '你 · 未提交的更改'
      : `${info.author}, ${formattedDate} · ${truncate(info.summary, this.maxSummaryLength)}`;

    const hoverMessage = this.buildHoverMarkdown(repoRoot, info);

    editor.setDecorations(this.decorationType, [
      {
        range,
        hoverMessage,
        renderOptions: {
          after: {
            contentText,
          },
        },
      },
    ]);
  }

  private buildHoverMarkdown(repoRoot: string, info: BlameLineInfo): vscode.MarkdownString {
    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = true;

    if (info.isUncommitted) {
      const diffArgs = encodeURIComponent(JSON.stringify([{ repoRoot }]));
      md.appendMarkdown(`**未提交的更改**\n\n`);
      md.appendMarkdown(`此行在工作区中已修改，尚未提交。\n\n`);
      md.appendMarkdown(`[查看合并差异](command:gitslate.openCombinedDiff?${diffArgs})`);
      return md;
    }

    const timeStr = formatRelativeChineseTime(info.authorTime);
    const copyArgs = encodeURIComponent(JSON.stringify([info.hash]));
    const commitDiffArgs = encodeURIComponent(JSON.stringify([{ repoRoot, hash: info.hash }]));
    const logArgs = encodeURIComponent(JSON.stringify([{ repoRoot, hash: info.hash }]));

    md.appendMarkdown(`**${escapeMd(info.summary)}**\n\n`);
    md.appendMarkdown(
      `\`${info.shortHash}\` · ${escapeMd(info.author)}${info.authorMail ? ` <${escapeMd(info.authorMail)}>` : ''} · ${timeStr}\n\n`,
    );
    md.appendMarkdown(
      `[查看此次提交差异](command:gitslate.openCommitDiff?${commitDiffArgs})  ·  ` +
        `[在 Git 日志中定位](command:gitslate.openGitLog?${logArgs})  ·  ` +
        `[复制提交号](command:gitslate.copyCommitHash?${copyArgs})`,
    );
    return md;
  }

  dispose(): void {
    this.decorationType.dispose();
    this.cache.clear();
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}

function truncate(str: string, max: number): string {
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
}

function escapeMd(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|]/g, '\\$&');
}
