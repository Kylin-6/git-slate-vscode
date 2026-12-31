import { tr } from '../shared/i18n.js';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type {
  CombinedDiffPayload,
  DiffWebviewMessage,
  ExtToDiffWebviewMessage,
} from '../shared/protocol.js';
import { readSetting } from '../configuration.js';
import {
  applyHunkAction,
  applyLineAction,
  getCommitCombinedDiff,
  getRangeCombinedDiff,
  getWorkingCombinedDiff,
} from '../git/diff.js';
import { discardPaths, stagePaths, unstagePaths } from '../git/operations.js';
import { resolveActiveSyntaxThemeVars } from '../features/themeTokens.js';
import type { RepoStore } from '../state/store.js';
import { pathsEqual } from '../git/pathUtils.js';
import { buildWebviewHtml } from './webviewHtml.js';

interface ActiveDiffContext {
  repoRoot: string;
  mode: 'working' | 'staged' | 'commit' | 'range';
  commitHash?: string;
  compareToHash?: string;
  workingPaths?: string[];
  focusPath?: string;
  lastPayload?: CombinedDiffPayload;
}

export class CombinedDiffManager implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private ready = false;
  private revision = 0;
  private ctx: ActiveDiffContext | undefined;
  private reloadAbort: AbortController | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly store: RepoStore,
  ) {
    this.disposables.push(
      this.store.onDidUpdateSnapshot((snapshot) => {
        if (
          this.panel &&
          this.ctx &&
          (this.ctx.mode === 'working' || this.ctx.mode === 'staged') &&
          pathsEqual(this.ctx.repoRoot, snapshot.repoRoot)
        ) {
          void this.reloadCurrent();
        }
      }),
      vscode.window.onDidChangeActiveColorTheme(() => {
        if (this.panel) {
          void this.pushSyntaxTheme();
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (this.ready && (e.affectsConfiguration('gitslate.diff.wrapLines') ||
            e.affectsConfiguration('gitslate.diff.wordHighlight'))) this.pushDisplay();
        if (
          this.panel &&
          (e.affectsConfiguration('workbench.colorTheme') ||
            e.affectsConfiguration('editor.tokenColorCustomizations') ||
            e.affectsConfiguration('editor.semanticTokenColorCustomizations'))
        ) {
          void this.pushSyntaxTheme();
        }
        if (
          this.panel &&
          this.ctx &&
          (e.affectsConfiguration('gitslate.diff.ignoreWhitespace') ||
            e.affectsConfiguration('gitslate.diff.contextLines') ||
            e.affectsConfiguration('gitslate.diff.maxFileSizeKB'))
        ) {
          void this.reloadCurrent();
        }
      }),
    );
  }

  private async pushSyntaxTheme(): Promise<void> {
    if (!this.panel) return;
    const vars = await resolveActiveSyntaxThemeVars();
    this.postMessage({ type: 'syntaxTheme', vars });
  }

  private pushDisplay(): void {
    this.postMessage({
      type: 'diffDisplay',
      wrapLines: readSetting('diff.wrapLines'),
      wordHighlight: readSetting('diff.wordHighlight'),
    });
  }

  private getConfig() {
    const cfg = vscode.workspace.getConfiguration('gitslate');
    return {
      defaultLayout: readSetting('diff.defaultLayout', cfg),
      defaultScope: readSetting('diff.defaultScope', cfg),
      ignoreWhitespace: readSetting('diff.ignoreWhitespace', cfg),
      maxFileSizeKB: readSetting('diff.maxFileSizeKB', cfg),
      contextLines: readSetting('diff.contextLines', cfg),
    };
  }

  async openWorkingDiff(
    repoRoot: string,
    options: { focusPath?: string; stagedOnly?: boolean } = {},
  ): Promise<void> {
    const mode = options.stagedOnly ? 'staged' : 'working';
    const previous = this.ctx;
    const sameContext = Boolean(previous && pathsEqual(previous.repoRoot, repoRoot)) && previous?.mode === mode;
    const alreadyVisible = this.panel?.visible;
    const panel = this.ensurePanel(mode === 'staged' ? tr('合并差异 (已暂存)') : tr('合并差异'));
    panel.reveal(vscode.ViewColumn.Active);

    if (sameContext && options.focusPath) {
      if (this.reloadAbort) {
        previous.focusPath = options.focusPath;
        return;
      }
      if (this.ready && previous.lastPayload?.files.some((file) => file.path === options.focusPath)) {
        this.postMessage({ type: 'focusFile', path: options.focusPath });
        if (alreadyVisible) return;
      }
    }
    this.ctx = {
      repoRoot,
      mode,
      focusPath: options.focusPath,
      lastPayload: sameContext ? previous.lastPayload : undefined,
    };
    await this.reloadCurrent();
  }

  async openCommitDiff(repoRoot: string, commitHash: string, focusPath?: string): Promise<void> {
    const sameCommit =
      this.panel &&
      this.ctx &&
      this.ctx.mode === 'commit' &&
      pathsEqual(this.ctx.repoRoot, repoRoot) &&
      this.ctx.commitHash === commitHash &&
      (this.ctx.lastPayload || this.reloadAbort);

    if (sameCommit) {
      this.revealCurrent(focusPath);
      return;
    }

    this.ctx = {
      repoRoot,
      mode: 'commit',
      commitHash,
      focusPath,
    };
    const panel = this.ensurePanel(tr('提交差异 {0}', commitHash.slice(0, 7)));
    panel.reveal(vscode.ViewColumn.Active);
    await this.reloadCurrent();
  }

  async openRangeDiff(
    repoRoot: string,
    fromHash: string,
    toHash?: string,
    focusPath?: string,
    workingPaths?: string[],
  ): Promise<void> {
    const sameRange =
      this.panel &&
      this.ctx &&
      this.ctx.mode === 'range' &&
      pathsEqual(this.ctx.repoRoot, repoRoot) &&
      this.ctx.commitHash === fromHash &&
      this.ctx.compareToHash === toHash &&
      Boolean(toHash) &&
      (this.ctx.lastPayload || this.reloadAbort);

    if (sameRange) {
      this.revealCurrent(focusPath);
      return;
    }

    this.ctx = {
      repoRoot,
      mode: 'range',
      commitHash: fromHash,
      compareToHash: toHash,
      workingPaths,
      focusPath,
    };
    const panel = this.ensurePanel(
      tr('对比 {0} .. {1}', fromHash.slice(0, 7), toHash ? toHash.slice(0, 7) : tr('工作区')),
    );
    panel.reveal(vscode.ViewColumn.Active);
    await this.reloadCurrent();
  }

  private revealCurrent(focusPath?: string): void {
    this.panel?.reveal(vscode.ViewColumn.Active);
    if (!focusPath || !this.ctx) return;
    if (this.ready && this.ctx.lastPayload) {
      this.postMessage({ type: 'focusFile', path: focusPath });
    } else {
      this.ctx.focusPath = focusPath;
    }
  }

  private ensurePanel(title: string): vscode.WebviewPanel {
    if (this.panel) {
      this.panel.title = title;
      return this.panel;
    }

    const panel = vscode.window.createWebviewPanel(
      'gitslate.combinedDiff',
      title,
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview')],
      },
    );

    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'gitslate-log.svg');
    panel.webview.html = buildWebviewHtml(panel, this.extensionUri, 'diff', title);

    panel.onDidDispose(() => {
      this.reloadAbort?.abort();
      this.reloadAbort = undefined;
      this.ready = false;
      this.panel = undefined;
      this.ctx = undefined;
    });

    panel.webview.onDidReceiveMessage((msg: DiffWebviewMessage) => {
      void this.handleMessage(msg);
    });

    this.panel = panel;
    return panel;
  }

  private postMessage(msg: ExtToDiffWebviewMessage): void {
    void this.panel?.webview.postMessage(msg);
  }

  private sendPayload(): void {
    if (!this.ready || !this.ctx?.lastPayload) return;
    const { lastPayload, focusPath } = this.ctx;
    this.ctx.focusPath = undefined;
    // Keep full hunks for patch actions. Transfer the focused file first and
    // bound the extra rows serialized across the extension/webview boundary.
    const revision = ++this.revision;
    const focus = focusPath
      ? Math.max(0, lastPayload.files.findIndex((file) => file.path === focusPath))
      : 0;
    let remaining = 2000;
    const files = lastPayload.files.map((file, index) => {
      if (!file.hunks.length || index === focus) return file;
      const rows = file.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
      if (rows <= remaining) {
        remaining -= rows;
        return file;
      }
      return { ...file, hunks: [], deferred: { revision, rows } };
    });
    this.postMessage({ type: 'payload', payload: { ...lastPayload, files, focusPath } });
  }

  private async reloadCurrent(): Promise<void> {
    if (!this.panel || !this.ctx) {
      return;
    }
    this.reloadAbort?.abort();
    const ctrl = new AbortController();
    this.reloadAbort = ctrl;

    const options = this.getConfig();
    try {
      let payload: CombinedDiffPayload;
      if (this.ctx.mode === 'commit' && this.ctx.commitHash) {
        payload = await getCommitCombinedDiff(this.ctx.repoRoot, this.ctx.commitHash, {
          focusPath: this.ctx.focusPath,
          ...options,
          signal: ctrl.signal,
        });
      } else if (this.ctx.mode === 'range' && this.ctx.commitHash) {
        payload = await getRangeCombinedDiff(
          this.ctx.repoRoot,
          this.ctx.commitHash,
          this.ctx.compareToHash,
          {
            workingPaths: this.ctx.workingPaths,
            focusPath: this.ctx.focusPath,
            ...options,
            signal: ctrl.signal,
          },
        );
      } else {
        payload = await getWorkingCombinedDiff(this.ctx.repoRoot, {
          stagedOnly: this.ctx.mode === 'staged',
          focusPath: this.ctx.focusPath,
          ...options,
          signal: ctrl.signal,
        });
      }

      if (ctrl.signal.aborted || !this.panel || !this.ctx) {
        return;
      }

      this.ctx.lastPayload = payload;
      this.panel.title = payload.title;
      this.sendPayload();
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || ctrl.signal.aborted) {
        return;
      }
      const text = err instanceof Error ? err.message : String(err);
      this.postMessage({ type: 'toast', level: 'error', text });
    } finally {
      if (this.reloadAbort === ctrl) {
        this.reloadAbort = undefined;
      }
    }
  }

  private async handleMessage(msg: DiffWebviewMessage): Promise<void> {
    if (!this.ctx) {
      return;
    }
    const { repoRoot } = this.ctx;

    try {
      switch (msg.type) {
        case 'ready':
          this.ready = true;
          this.pushDisplay();
          if (this.ctx.lastPayload) this.sendPayload();
          else if (!this.reloadAbort) void this.reloadCurrent();
          await this.pushSyntaxTheme();
          break;

        case 'loadFile': {
          const file = this.ctx.lastPayload?.files[msg.index];
          if (file && msg.revision === this.revision) {
            this.postMessage({ type: 'file', revision: msg.revision, index: msg.index, file });
          }
          break;
        }

        case 'refresh':
          await this.reloadCurrent();
          break;

        case 'openFileAtLine': {
          const fullPath = path.join(repoRoot, msg.path);
          const exists = await fs
            .access(fullPath)
            .then(() => true)
            .catch(() => false);
          if (!exists) {
            const repo = this.store.findRepoForPath(repoRoot);
            const branch = repo ? this.store.getSnapshot(repo.id)?.branch : undefined;
            const branchLabel = branch ? ` (${branch})` : '';
            const file = this.ctx.lastPayload?.files.find((f) => f.path === msg.path);
            let notice: string;
            if (this.ctx.mode === 'commit' || this.ctx.mode === 'range') {
              notice =
                file?.status === 'D'
                  ? tr('无法跳转：{0} 已在该历史提交中被删除', msg.path)
                  : tr('当前分支{0}工作区中不存在 {1}（该文件属于其他分支或历史提交，可能已删除或重命名）', branchLabel, msg.path);
            } else {
              notice = tr('当前工作区中不存在 {0}（该文件已被删除或移动）', msg.path);
            }
            this.postMessage({ type: 'toast', level: 'info', text: notice });
            break;
          }
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fullPath));
          const editor = await vscode.window.showTextDocument(doc, { preview: false });
          const targetLine = Math.max(0, Math.min(msg.line - 1, doc.lineCount - 1));
          const pos = new vscode.Position(targetLine, 0);
          editor.selection = new vscode.Selection(pos, pos);
          editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
          break;
        }

        case 'stageHunk': {
          const payload = this.ctx.lastPayload;
          const file = payload?.files.find(
            (f) => f.path === msg.filePath && f.staged === msg.staged,
          );
          const hunk = file?.hunks.find((h) => h.id === msg.hunkId);
          if (!file || !hunk) return;
          await applyHunkAction(repoRoot, file, hunk, msg.staged ? 'unstage' : 'stage');
          await this.refreshRepoAndDiff(repoRoot);
          break;
        }

        case 'discardHunk': {
          const payload = this.ctx.lastPayload;
          const file = payload?.files.find(
            (f) => f.path === msg.filePath && f.staged === msg.staged,
          );
          const hunk = file?.hunks.find((h) => h.id === msg.hunkId);
          if (!file || !hunk) return;
          const confirm = await vscode.window.showWarningMessage(
            tr('确定要丢弃 {0} 中的这个代码块更改吗？此操作不可撤销。', file.path),
            { modal: true },
            tr('丢弃更改'),
          );
          if (confirm !== tr('丢弃更改')) return;
          await applyHunkAction(repoRoot, file, hunk, msg.staged ? 'unstage' : 'discard');
          await this.refreshRepoAndDiff(repoRoot);
          break;
        }

        case 'stageLines': {
          const payload = this.ctx.lastPayload;
          const file = payload?.files.find(
            (f) => f.path === msg.filePath && f.staged === msg.staged,
          );
          const hunk = file?.hunks.find((h) => h.id === msg.hunkId);
          if (!file || !hunk) return;
          await applyLineAction(
            repoRoot,
            file,
            hunk,
            msg.lineIndices,
            msg.staged ? 'unstage' : 'stage',
          );
          await this.refreshRepoAndDiff(repoRoot);
          break;
        }

        case 'discardLines': {
          const payload = this.ctx.lastPayload;
          const file = payload?.files.find(
            (f) => f.path === msg.filePath && f.staged === msg.staged,
          );
          const hunk = file?.hunks.find((h) => h.id === msg.hunkId);
          if (!file || !hunk) return;
          const confirm = await vscode.window.showWarningMessage(
            tr('确定要丢弃 {0} 中选中的 {1} 行更改吗？此操作不可撤销。', file.path, msg.lineIndices.length),
            { modal: true },
            tr('丢弃选中行'),
          );
          if (confirm !== tr('丢弃选中行')) return;
          await applyLineAction(
            repoRoot,
            file,
            hunk,
            msg.lineIndices,
            msg.staged ? 'unstage' : 'discard',
          );
          await this.refreshRepoAndDiff(repoRoot);
          break;
        }

        case 'stageFile': {
          if (msg.staged) {
            await unstagePaths(repoRoot, [msg.filePath]);
          } else {
            await stagePaths(repoRoot, [msg.filePath]);
          }
          await this.refreshRepoAndDiff(repoRoot);
          break;
        }

        case 'discardFile': {
          const confirm = await vscode.window.showWarningMessage(
            tr('确定要丢弃 {0} 的全部更改吗？此操作不可撤销。', msg.filePath),
            { modal: true },
            tr('丢弃更改'),
          );
          if (confirm !== tr('丢弃更改')) return;
          await discardPaths(repoRoot, [msg.filePath], msg.isUntracked);
          await this.refreshRepoAndDiff(repoRoot);
          break;
        }
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      this.postMessage({ type: 'toast', level: 'error', text });
    }
  }

  private async refreshRepoAndDiff(repoRoot: string): Promise<void> {
    const repo = this.store.findRepoForPath(repoRoot);
    if (repo) {
      // A new snapshot triggers the listener. Retry here only if the status read failed.
      const before = this.store.getSnapshot(repo.id);
      const after = await this.store.refreshRepo(repo.id);
      if (after !== before || !this.ctx || !pathsEqual(this.ctx.repoRoot, repoRoot)) return;
    }
    await this.reloadCurrent();
  }

  dispose(): void {
    this.panel?.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
