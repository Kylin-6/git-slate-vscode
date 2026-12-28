import type * as vscode from 'vscode';
import type { CommitMode, FileViewMode } from '../shared/protocol.js';

interface RepoUiState {
  selectedPaths: string[];
  hasInitializedSelection: boolean;
  draftMessage: string;
  amend: boolean;
}

const STORAGE_KEY = 'gitslate.changelistState.v1';

interface PersistedState {
  activeRepoId?: string;
  commitMode?: CommitMode;
  viewMode?: FileViewMode;
  repos: Record<string, RepoUiState>;
}

export class ChangelistStateManager {
  private state: PersistedState;

  constructor(
    private readonly memento: vscode.Memento,
    defaultCommitMode: CommitMode = 'changelist',
    defaultViewMode: FileViewMode = 'flat',
  ) {
    const loaded = memento.get<PersistedState>(STORAGE_KEY);
    this.state = {
      activeRepoId: loaded?.activeRepoId,
      commitMode: loaded?.commitMode ?? defaultCommitMode,
      viewMode: loaded?.viewMode ?? defaultViewMode,
      repos: loaded?.repos ?? {},
    };
  }

  private save(): void {
    void this.memento.update(STORAGE_KEY, this.state);
  }

  getActiveRepoId(): string | undefined {
    return this.state.activeRepoId;
  }

  setActiveRepoId(repoId: string | undefined): void {
    this.state.activeRepoId = repoId;
    this.save();
  }

  getCommitMode(): CommitMode {
    return this.state.commitMode ?? 'changelist';
  }

  setCommitMode(mode: CommitMode): void {
    this.state.commitMode = mode;
    this.save();
  }

  getViewMode(): FileViewMode {
    return this.state.viewMode ?? 'flat';
  }

  setViewMode(mode: FileViewMode): void {
    this.state.viewMode = mode;
    this.save();
  }

  private ensureRepo(repoId: string): RepoUiState {
    let entry = this.state.repos[repoId];
    if (!entry) {
      entry = {
        selectedPaths: [],
        hasInitializedSelection: false,
        draftMessage: '',
        amend: false,
      };
      this.state.repos[repoId] = entry;
    }
    return entry;
  }

  /**
   * Reconcile selection with the current set of changed/untracked paths.
   * By default, newly tracked changes are selected on first load (Winc behavior).
   */
  reconcileSelection(repoId: string, trackedPaths: string[], allPaths: string[]): string[] {
    const entry = this.ensureRepo(repoId);
    const validSet = new Set(allPaths);

    if (!entry.hasInitializedSelection) {
      entry.selectedPaths = [...trackedPaths];
      entry.hasInitializedSelection = true;
      this.save();
      return entry.selectedPaths;
    }

    const filtered = entry.selectedPaths.filter((p) => validSet.has(p));
    if (filtered.length !== entry.selectedPaths.length) {
      entry.selectedPaths = filtered;
      this.save();
    }
    return entry.selectedPaths;
  }

  getSelectedPaths(repoId: string): string[] {
    return this.ensureRepo(repoId).selectedPaths;
  }

  setSelectedPaths(repoId: string, paths: string[]): void {
    const entry = this.ensureRepo(repoId);
    entry.selectedPaths = Array.from(new Set(paths));
    entry.hasInitializedSelection = true;
    this.save();
  }

  togglePaths(repoId: string, paths: string[], selected: boolean): string[] {
    const entry = this.ensureRepo(repoId);
    const set = new Set(entry.selectedPaths);
    for (const p of paths) {
      if (selected) {
        set.add(p);
      } else {
        set.delete(p);
      }
    }
    entry.selectedPaths = Array.from(set);
    entry.hasInitializedSelection = true;
    this.save();
    return entry.selectedPaths;
  }

  getDraftMessage(repoId: string): string {
    return this.ensureRepo(repoId).draftMessage;
  }

  setDraftMessage(repoId: string, message: string): void {
    const entry = this.ensureRepo(repoId);
    entry.draftMessage = message;
    this.save();
  }

  getAmend(repoId: string): boolean {
    return this.ensureRepo(repoId).amend;
  }

  setAmend(repoId: string, amend: boolean): void {
    const entry = this.ensureRepo(repoId);
    entry.amend = amend;
    this.save();
  }
}
