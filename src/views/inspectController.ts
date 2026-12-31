import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';
import type {
  CommitDetail,
  FileHistoryItem,
  FileOwnershipStats,
  InspectActiveFile,
  InspectLineBlame,
  InspectSidebarState,
  LineHistoryEntry,
} from '../shared/protocol.js';
import type { BlameCache, BlameLineInfo } from '../git/blame.js';
import {
  computeFileOwnership,
  getFileHistoryPage,
  getLineHistory,
} from '../git/inspect.js';
import { getCommitDetail } from '../git/log.js';
import {
  pathsEqual,
  relativePosixPathInside,
  tryNativeRealpath,
} from '../git/pathUtils.js';
import { formatDetailRelativeTime, formatExactDateTime } from '../git/timeFormat.js';
import type { RepoStore } from '../state/store.js';

const HISTORY_PAGE_SIZE = 40;
const DETAIL_CACHE_MAX = 30;

function splitRelPath(relPath: string): { fileName: string; dir: string } {
  const idx = relPath.lastIndexOf('/');
  if (idx === -1) {
    return { fileName: relPath, dir: '' };
  }
  return { fileName: relPath.slice(idx + 1), dir: relPath.slice(0, idx) };
}

function toInspectLineBlame(
  info: BlameLineInfo,
  lineStart: number,
  lineEnd: number,
): InspectLineBlame {
  return {
    lineStart,
    lineEnd,
    hash: info.hash,
    shortHash: info.shortHash,
    author: info.author,
    authorMail: info.authorMail,
    authorTime: info.authorTime,
    relativeTime: info.isUncommitted ? tr('未提交') : formatDetailRelativeTime(info.authorTime),
    exactTime: info.isUncommitted ? tr('当前工作区未提交更改') : formatExactDateTime(info.authorTime),
    summary: info.summary,
    isUncommitted: info.isUncommitted,
  };
}

export class InspectController implements vscode.Disposable {
  private active = false;
  private pinned = false;
  private activeFile: InspectActiveFile | null = null;
  private currentSelection: { start: number; end: number } = { start: 1, end: 1 };
  private lineBlame: InspectLineBlame | null = null;
  private selectedCommitHash: string | null = null;
  private selectedCommitDetail: CommitDetail | null = null;
  private loadingDetail = false;
  private ownership: FileOwnershipStats | null = null;
  private fileHistory: FileHistoryItem[] = [];
  private hasMoreHistory = false;
  private loadingHistory = false;
  private loadingMoreHistory = false;
  private lineHistory: LineHistoryEntry[] = [];
  private lineHistoryRange: { start: number; end: number } | null = null;
  private loadingLineHistory = false;
  private lineHistoryError: string | null = null;
  private error: string | null = null;

  private pendingBlame: Promise<Map<number, BlameLineInfo>> | undefined;
  private ownershipSource: Map<number, BlameLineInfo> | undefined;
  private historyAbort: AbortController | undefined;
  private detailAbort: AbortController | undefined;
  private lineHistoryAbort: AbortController | undefined;
  private lineDetailTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly detailCache = new Map<string, CommitDetail>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly store: RepoStore,
    private readonly blameCache: BlameCache,
    private readonly onDidChange: () => void,
  ) {
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (!this.active || this.pinned) return;
        this.syncFromEditor(editor, false);
      }),
      vscode.window.onDidChangeTextEditorSelection((e) => {
        if (!this.active || this.pinned) return;
        if (e.textEditor !== vscode.window.activeTextEditor) return;
        this.handleSelectionChange(e.textEditor);
      }),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (doc.uri.scheme !== 'file') return;
        if (!this.active || !this.activeFile) return;
        if (pathsEqual(this.activeFile.fsPath, doc.uri.fsPath)) {
          // A save changes working-tree blame, but leaves committed history intact.
          if (this.activeFile.isDirty) this.activeFile = { ...this.activeFile, isDirty: false };
          this.updateLineBlameFast();
        }
      }),
      this.store.onDidHeadChange((repoRoot) => {
        this.detailCache.clear();
        if (!this.active || !this.activeFile) return;
        if (pathsEqual(this.activeFile.repoRoot, repoRoot)) {
          void this.refreshCurrentFile();
        }
      }),
      this.store.onDidChangeRepos(() => {
        if (!this.active) return;
        if (!this.pinned) {
          this.syncFromEditor(vscode.window.activeTextEditor, true);
        }
      }),
    );
  }

  getState(): InspectSidebarState {
    return {
      activeFile: this.activeFile,
      pinned: this.pinned,
      lineBlame: this.lineBlame,
      selectedCommitHash: this.selectedCommitHash,
      selectedCommitDetail: this.selectedCommitDetail,
      loadingDetail: this.loadingDetail,
      ownership: this.ownership,
      fileHistory: this.fileHistory,
      hasMoreHistory: this.hasMoreHistory,
      loadingHistory: this.loadingHistory,
      loadingMoreHistory: this.loadingMoreHistory,
      lineHistory: this.lineHistory,
      lineHistoryRange: this.lineHistoryRange,
      loadingLineHistory: this.loadingLineHistory,
      lineHistoryError: this.lineHistoryError,
      error: this.error,
    };
  }

  getActiveFile(): InspectActiveFile | null {
    return this.activeFile;
  }

  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (active) {
      if (!this.pinned || !this.activeFile) {
        this.syncFromEditor(vscode.window.activeTextEditor, false);
      } else {
        this.onDidChange();
      }
    }
  }

  togglePin(): void {
    this.pinned = !this.pinned;
    if (!this.pinned && this.active) {
      this.syncFromEditor(vscode.window.activeTextEditor, false);
    } else {
      this.onDidChange();
    }
  }

  async refresh(): Promise<void> {
    if (this.activeFile) {
      this.blameCache.invalidateFile(this.activeFile.fsPath);
    }
    this.detailCache.clear();
    if (!this.pinned) {
      this.syncFromEditor(vscode.window.activeTextEditor, true);
    } else {
      await this.refreshCurrentFile();
    }
  }

  /**
   * Explicitly inspect the current active editor (or a specific file URI),
   * unpinning if necessary so the user sees the requested file immediately.
   */
  inspectActiveEditor(): void {
    this.pinned = false;
    this.active = true;
    this.syncFromEditor(vscode.window.activeTextEditor, false);
  }

  private resolveEditorFile(editor: vscode.TextEditor | undefined): InspectActiveFile | null {
    if (!editor || editor.document.uri.scheme !== 'file') {
      return null;
    }
    const fsPath = editor.document.uri.fsPath;
    const repo = this.store.findRepoForPath(fsPath);
    if (!repo) {
      return null;
    }
    let relPath = relativePosixPathInside(repo.root, fsPath);
    if (!relPath) {
      const real = tryNativeRealpath(fsPath);
      relPath = real ? relativePosixPathInside(repo.root, real) : null;
    }
    if (!relPath) {
      return null;
    }
    const { fileName, dir } = splitRelPath(relPath);
    return {
      repoRoot: repo.root,
      repoName: repo.name,
      relPath,
      fileName,
      dir,
      fsPath,
      isDirty: editor.document.isDirty,
    };
  }

  private readEditorSelection(editor: vscode.TextEditor): { start: number; end: number } {
    const sel = editor.selection;
    const start = sel.start.line + 1;
    let end = sel.end.line + 1;
    // If multi-line selection ends at column 0 of the next line, exclude that trailing empty line
    if (!sel.isEmpty && sel.end.line > sel.start.line && sel.end.character === 0) {
      end = sel.end.line;
    }
    return { start: Math.max(1, start), end: Math.max(start, end) };
  }

  private syncFromEditor(editor: vscode.TextEditor | undefined, forceReload: boolean): void {
    const nextFile = this.resolveEditorFile(editor);

    if (!nextFile) {
      // Keep last inspected file when focus moves to output/terminal/webview,
      // unless there is genuinely no open file editor in the window
      if (!editor && this.activeFile) {
        return;
      }
      if (!editor || editor.document.uri.scheme !== 'file') {
        if (this.activeFile) return;
      }
      this.cancelLineHistory();
      this.activeFile = null;
      this.lineBlame = null;
      this.selectedCommitHash = null;
      this.selectedCommitDetail = null;
      this.ownership = null;
      this.fileHistory = [];
      this.hasMoreHistory = false;
      this.lineHistory = [];
      this.lineHistoryRange = null;
      this.historyAbort?.abort();
      this.loadingHistory = false;
      this.ownershipSource = undefined;
      this.error = null;
      this.onDidChange();
      return;
    }

    const sel = editor ? this.readEditorSelection(editor) : { start: 1, end: 1 };
    const isSameFile =
      nextFile.repoRoot === this.activeFile?.repoRoot && nextFile.relPath === this.activeFile.relPath;

    if (
      !isSameFile || forceReload ||
      sel.start !== this.currentSelection.start ||
      sel.end !== this.currentSelection.end
    ) {
      this.cancelLineHistory();
    }
    this.activeFile = nextFile;
    this.currentSelection = sel;

    if (isSameFile && !forceReload) {
      this.updateLineBlameFast(editor);
      return;
    }

    // Switching to a new file: reset per-file transient state cleanly
    this.selectedCommitHash = null;
    this.selectedCommitDetail = null;
    this.lineHistory = [];
    this.lineHistoryRange = null;
    this.lineHistoryError = null;
    this.error = null;

    if (!isSameFile) {
      this.fileHistory = [];
      this.hasMoreHistory = false;
      this.ownershipSource = undefined;
      this.ownership = null;
      this.lineBlame = null;
    }
    void this.refreshCurrentFile(editor);
  }

  private handleSelectionChange(editor: vscode.TextEditor): void {
    if (!this.activeFile || editor.document.uri.scheme !== 'file') return;
    if (editor.document.uri.fsPath !== this.activeFile.fsPath) {
      this.syncFromEditor(editor, false);
      return;
    }

    const sel = this.readEditorSelection(editor);
    if (
      sel.start === this.currentSelection.start &&
      sel.end === this.currentSelection.end
    ) {
      return;
    }
    this.cancelLineHistory();
    this.currentSelection = sel;
    this.updateLineBlameFast(editor);
  }

  private updateLineBlameFast(editor?: vscode.TextEditor): void {
    const file = this.activeFile;
    if (!file) return;
    const map = this.blameCache.getCachedFile(file.fsPath);
    if (!map) {
      const contents = editor?.document.isDirty ? () => editor.document.getText() : undefined;
      const load = this.blameCache.loadFile(file.repoRoot, file.fsPath, contents);
      if (this.pendingBlame === load) return;
      if (this.lineDetailTimer) clearTimeout(this.lineDetailTimer);
      this.pendingBlame = load;
      this.onDidChange();
      void load.then((loaded) => {
        if (this.pendingBlame !== load) return;
        this.pendingBlame = undefined;
        if (this.activeFile?.fsPath !== file.fsPath) return;
        if (this.blameCache.getCachedFile(file.fsPath) === loaded) this.updateLineBlameFast();
      });
      return;
    }

    this.pendingBlame = undefined;
    if (map !== this.ownershipSource) {
      this.ownershipSource = map;
      this.ownership = computeFileOwnership(map);
    }
    const { start, end } = this.currentSelection;
    const info = map.get(start);
    this.lineBlame = info ? toInspectLineBlame(info, start, end) : null;
    this.scheduleAutoLineDetail();
    this.onDidChange();
  }

  private scheduleAutoLineDetail(): void {
    if (this.lineDetailTimer) {
      clearTimeout(this.lineDetailTimer);
      this.lineDetailTimer = undefined;
    }
    if (!this.active || !this.activeFile || this.selectedCommitHash) return;
    const targetHash =
      this.lineBlame && !this.lineBlame.isUncommitted
        ? this.lineBlame.hash
        : this.fileHistory[0]?.hash;
    if (!targetHash) return;
    if (this.selectedCommitDetail?.hash === targetHash) return;

    const cacheKey = `${this.activeFile.repoRoot}::${targetHash}`;
    const cached = this.detailCache.get(cacheKey);
    if (cached) {
      this.selectedCommitDetail = cached;
      this.loadingDetail = false;
      return;
    }

    this.lineDetailTimer = setTimeout(() => {
      this.lineDetailTimer = undefined;
      if (!this.selectedCommitHash) {
        void this.fetchCommitDetail(targetHash);
      }
    }, 160);
  }

  private async refreshCurrentFile(editor?: vscode.TextEditor): Promise<void> {
    const file = this.activeFile;
    if (!file) return;

    this.historyAbort?.abort();
    const ctrl = new AbortController();
    this.historyAbort = ctrl;

    this.loadingHistory = true;
    this.error = null;
    const activeEd =
      editor ??
      (vscode.window.activeTextEditor &&
      pathsEqual(vscode.window.activeTextEditor.document.uri.fsPath, file.fsPath)
        ? vscode.window.activeTextEditor
        : undefined);
    this.updateLineBlameFast(activeEd);

    try {
      const historyPage = await getFileHistoryPage(file.repoRoot, file.relPath, {
        limit: HISTORY_PAGE_SIZE,
        skip: 0,
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;

      this.fileHistory = historyPage.items;
      this.hasMoreHistory = historyPage.hasMore;

      // Keep selectedCommitHash valid if still present, otherwise let the card follow lineBlame / latest
      if (
        this.selectedCommitHash &&
        !this.fileHistory.some((item) => item.hash === this.selectedCommitHash)
      ) {
        this.selectedCommitHash = null;
        this.selectedCommitDetail = null;
      }
      if (!this.pendingBlame) this.scheduleAutoLineDetail();
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || ctrl.signal.aborted) return;
      this.error = err instanceof Error ? err.message : String(err);
    } finally {
      if (!ctrl.signal.aborted) {
        this.loadingHistory = false;
        this.onDidChange();
      }
    }
  }

  async loadMoreHistory(): Promise<void> {
    if (!this.activeFile || this.loadingHistory || this.loadingMoreHistory || !this.hasMoreHistory) {
      return;
    }

    const file = this.activeFile;
    this.loadingMoreHistory = true;
    this.onDidChange();

    try {
      const page = await getFileHistoryPage(file.repoRoot, file.relPath, {
        limit: HISTORY_PAGE_SIZE,
        skip: this.fileHistory.length,
      });
      if (!this.activeFile || this.activeFile.relPath !== file.relPath) return;

      const seen = new Set(this.fileHistory.map((c) => c.hash));
      const appended = page.items.filter((c) => !seen.has(c.hash));
      this.fileHistory = [...this.fileHistory, ...appended];
      this.hasMoreHistory = page.hasMore;
    } finally {
      this.loadingMoreHistory = false;
      this.onDidChange();
    }
  }

  async selectCommit(hash: string | null): Promise<void> {
    if (this.lineDetailTimer) {
      clearTimeout(this.lineDetailTimer);
      this.lineDetailTimer = undefined;
    }
    if (!hash) {
      this.selectedCommitHash = null;
      this.selectedCommitDetail = null;
      this.loadingDetail = false;
      this.detailAbort?.abort();
      this.scheduleAutoLineDetail();
      this.onDidChange();
      return;
    }

    if (!this.activeFile) return;

    this.selectedCommitHash = hash;
    await this.fetchCommitDetail(hash);
  }

  private async fetchCommitDetail(hash: string): Promise<void> {
    if (!this.activeFile) return;
    const repoRoot = this.activeFile.repoRoot;
    const cacheKey = `${repoRoot}::${hash}`;
    const cached = this.detailCache.get(cacheKey);
    if (cached) {
      this.selectedCommitDetail = cached;
      this.loadingDetail = false;
      this.onDidChange();
      return;
    }

    this.detailAbort?.abort();
    const ctrl = new AbortController();
    this.detailAbort = ctrl;

    this.loadingDetail = true;
    this.onDidChange();

    try {
      const detail = await getCommitDetail(repoRoot, hash, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (this.detailCache.size >= DETAIL_CACHE_MAX) {
        const oldest = this.detailCache.keys().next().value;
        if (oldest) this.detailCache.delete(oldest);
      }
      this.detailCache.set(cacheKey, detail);
      this.selectedCommitDetail = detail;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || ctrl.signal.aborted) return;
      this.selectedCommitDetail = null;
    } finally {
      if (!ctrl.signal.aborted) {
        this.loadingDetail = false;
        this.onDidChange();
      }
    }
  }

  private cancelLineHistory(): void {
    this.lineHistoryAbort?.abort();
    this.lineHistoryAbort = undefined;
    this.loadingLineHistory = false;
  }

  async loadLineHistory(startLine?: number, endLine?: number): Promise<void> {
    if (!this.activeFile || this.loadingLineHistory) return;
    const { start, end } = this.currentSelection;
    // A debounced message can arrive after the editor has already moved.
    if (startLine !== undefined && startLine !== start) return;
    if (endLine !== undefined && endLine !== end) return;

    const ctrl = new AbortController();
    this.lineHistoryAbort = ctrl;

    this.loadingLineHistory = true;
    this.onDidChange();

    try {
      const entries = await getLineHistory(
        this.activeFile.repoRoot,
        this.activeFile.relPath,
        start,
        end,
        { limit: 15, signal: ctrl.signal },
      );
      if (ctrl.signal.aborted) return;
      this.lineHistory = entries;
      this.lineHistoryError = null;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || ctrl.signal.aborted) return;
      this.lineHistory = [];
      this.lineHistoryError = err instanceof Error ? err.message : String(err);
    } finally {
      if (!ctrl.signal.aborted) {
        this.lineHistoryRange = { start, end };
        this.lineHistoryAbort = undefined;
        this.loadingLineHistory = false;
        this.onDidChange();
      }
    }
  }

  dispose(): void {
    this.pendingBlame = undefined;
    if (this.lineDetailTimer) {
      clearTimeout(this.lineDetailTimer);
    }
    this.historyAbort?.abort();
    this.detailAbort?.abort();
    this.lineHistoryAbort?.abort();
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
