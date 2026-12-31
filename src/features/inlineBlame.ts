import * as vscode from 'vscode';
import type { BlameCache, BlameLineInfo } from '../git/blame.js';
import { pathsEqual } from '../git/pathUtils.js';
import {
  formatBlameChineseDate,
  formatBlameIsoDate,
  formatDetailRelativeTime,
  formatRelativeChineseTime,
} from '../git/timeFormat.js';
import { formatInlineBlameText } from '../shared/blameFormat.js';
import {
  sanitizeSettingValue,
  type BlameDateFormat,
  type BlameDisplayFormat,
  type BlameFontStyle,
} from '../shared/settings.js';
import type { RepoStore } from '../state/store.js';

export class InlineBlameController implements vscode.Disposable {
  private pending: Promise<Map<number, BlameLineInfo>> | undefined;
  private lastSelection: { editor: vscode.TextEditor; line: number; version: number } | undefined;
  private decorationType: vscode.TextEditorDecorationType;
  private readonly disposables: vscode.Disposable[] = [];
  private enabled: boolean;
  private format: BlameDisplayFormat;
  private dateFormat: BlameDateFormat;
  private maxSummaryLength: number;
  private showUncommitted: boolean;
  private hideOnEmptyLines: boolean;
  private fontStyle: BlameFontStyle;
  private opacity: number;
  private marginCh: number;

  constructor(
    private readonly store: RepoStore,
    private readonly cache: BlameCache,
  ) {
    const cfg = vscode.workspace.getConfiguration('gitslate');
    this.enabled = sanitizeSettingValue('inlineBlame.enabled', cfg.get('inlineBlame.enabled'));
    this.format = sanitizeSettingValue('inlineBlame.format', cfg.get('inlineBlame.format'));
    this.dateFormat = sanitizeSettingValue(
      'inlineBlame.dateFormat',
      cfg.get('inlineBlame.dateFormat'),
    );
    this.maxSummaryLength = sanitizeSettingValue(
      'inlineBlame.maxSummaryLength',
      cfg.get('inlineBlame.maxSummaryLength'),
    );
    this.showUncommitted = sanitizeSettingValue(
      'inlineBlame.showUncommitted',
      cfg.get('inlineBlame.showUncommitted'),
    );
    this.hideOnEmptyLines = sanitizeSettingValue(
      'inlineBlame.hideOnEmptyLines',
      cfg.get('inlineBlame.hideOnEmptyLines'),
    );
    this.fontStyle = sanitizeSettingValue(
      'inlineBlame.fontStyle',
      cfg.get('inlineBlame.fontStyle'),
    );
    this.opacity = sanitizeSettingValue('inlineBlame.opacity', cfg.get('inlineBlame.opacity'));
    this.marginCh = sanitizeSettingValue('inlineBlame.marginCh', cfg.get('inlineBlame.marginCh'));

    this.decorationType = this.createDecorationType();

    this.disposables.push(
      vscode.window.onDidChangeTextEditorSelection((e) => {
        const editor = e.textEditor;
        if (!this.enabled || editor !== vscode.window.activeTextEditor) return;
        const last = this.lastSelection;
        if (
          last?.editor === editor &&
          last.line === editor.selection.active.line &&
          last.version === editor.document.version
        ) {
          return;
        }
        this.updateEditor(editor);
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        this.lastSelection = undefined;
        if (editor) {
          this.updateEditor(editor);
        }
      }),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (doc.uri.scheme === 'file') {
          const editor = vscode.window.activeTextEditor;
          if (editor && pathsEqual(editor.document.uri.fsPath, doc.uri.fsPath)) {
            this.updateEditor(editor);
          }
        }
      }),
      this.store.onDidChangeRepos(() => {
        this.refreshActive();
      }),
      this.store.onDidHeadChange(() => {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
          this.updateEditor(editor);
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!e.affectsConfiguration('gitslate.inlineBlame')) {
          return;
        }
        const nextCfg = vscode.workspace.getConfiguration('gitslate');
        this.enabled = sanitizeSettingValue(
          'inlineBlame.enabled',
          nextCfg.get('inlineBlame.enabled'),
        );
        this.format = sanitizeSettingValue(
          'inlineBlame.format',
          nextCfg.get('inlineBlame.format'),
        );
        this.dateFormat = sanitizeSettingValue(
          'inlineBlame.dateFormat',
          nextCfg.get('inlineBlame.dateFormat'),
        );
        this.maxSummaryLength = sanitizeSettingValue(
          'inlineBlame.maxSummaryLength',
          nextCfg.get('inlineBlame.maxSummaryLength'),
        );
        this.showUncommitted = sanitizeSettingValue(
          'inlineBlame.showUncommitted',
          nextCfg.get('inlineBlame.showUncommitted'),
        );
        this.hideOnEmptyLines = sanitizeSettingValue(
          'inlineBlame.hideOnEmptyLines',
          nextCfg.get('inlineBlame.hideOnEmptyLines'),
        );
        const nextFontStyle = sanitizeSettingValue(
          'inlineBlame.fontStyle',
          nextCfg.get('inlineBlame.fontStyle'),
        );
        const nextOpacity = sanitizeSettingValue(
          'inlineBlame.opacity',
          nextCfg.get('inlineBlame.opacity'),
        );
        const nextMarginCh = sanitizeSettingValue(
          'inlineBlame.marginCh',
          nextCfg.get('inlineBlame.marginCh'),
        );

        if (
          nextFontStyle !== this.fontStyle ||
          nextOpacity !== this.opacity ||
          nextMarginCh !== this.marginCh
        ) {
          this.fontStyle = nextFontStyle;
          this.opacity = nextOpacity;
          this.marginCh = nextMarginCh;
          this.recreateDecorationType();
        }
        this.refreshActive();
      }),
    );

    this.refreshActive();
  }

  private createDecorationType(): vscode.TextEditorDecorationType {
    const opacityVal = Math.max(0.2, Math.min(1, this.opacity / 100));
    return vscode.window.createTextEditorDecorationType({
      after: {
        margin: `0 0 0 ${this.marginCh}ch`,
        color: new vscode.ThemeColor('editorCodeLens.foreground'),
        fontStyle: this.fontStyle,
        textDecoration: opacityVal < 1 ? `none; opacity: ${opacityVal.toFixed(2)};` : 'none',
      },
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedOpen,
    });
  }

  private recreateDecorationType(): void {
    const old = this.decorationType;
    this.decorationType = this.createDecorationType();
    old.dispose();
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
    const lineZeroBased = editor.selection.active.line;
    this.lastSelection = { editor, line: lineZeroBased, version: editor.document.version };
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

    if (this.hideOnEmptyLines && editor.document.lineAt(lineZeroBased).text.trim().length === 0) {
      editor.setDecorations(this.decorationType, []);
      return;
    }

    const lineOneBased = lineZeroBased + 1;

    // Fast path: 0ms O(1) cache lookup
    const cached = this.cache.getCachedFile(filePath);
    if (cached) {
      this.applyDecoration(editor, lineZeroBased, repo.root, cached.get(lineOneBased));
      return;
    }

    // Async load file blame into cache, then render if still on this file
    const contents = editor.document.isDirty ? () => editor.document.getText() : undefined;
    const load = this.cache.loadFile(repo.root, filePath, contents);
    if (this.pending === load) return;
    this.pending = load;
    void load.then((map) => {
      if (this.pending !== load) return;
      this.pending = undefined;
      const active = vscode.window.activeTextEditor;
      if (active?.document === editor.document && this.cache.getCachedFile(filePath) === map) {
        this.updateEditor(active);
      }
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

    const formattedDate =
      this.dateFormat === 'iso'
        ? formatBlameIsoDate(info.authorTime)
        : this.dateFormat === 'relative'
          ? formatDetailRelativeTime(info.authorTime)
          : formatBlameChineseDate(info.authorTime);

    const contentText = formatInlineBlameText(
      {
        shortHash: info.shortHash,
        author: info.author,
        summary: info.summary,
        formattedDate,
        isUncommitted: info.isUncommitted,
      },
      {
        format: this.format,
        maxSummaryLength: this.maxSummaryLength,
        showUncommitted: this.showUncommitted,
      },
    );

    if (!contentText) {
      editor.setDecorations(this.decorationType, []);
      return;
    }

    const lineText = editor.document.lineAt(lineZeroBased);
    const range = new vscode.Range(
      lineZeroBased,
      lineText.range.end.character,
      lineZeroBased,
      lineText.range.end.character,
    );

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
      md.appendMarkdown(
        `[查看合并差异](command:gitslate.openCombinedDiff?${diffArgs})  ·  ` +
          `[在文件透视中查看](command:gitslate.inspectCurrentFile)`,
      );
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
        `[在文件透视中查看](command:gitslate.inspectCurrentFile)  ·  ` +
        `[在 Git 日志中定位](command:gitslate.openGitLog?${logArgs})  ·  ` +
        `[复制提交号](command:gitslate.copyCommitHash?${copyArgs})`,
    );
    return md;
  }

  dispose(): void {
    this.decorationType.dispose();
    this.pending = undefined;
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}

function escapeMd(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|]/g, '\\$&');
}
