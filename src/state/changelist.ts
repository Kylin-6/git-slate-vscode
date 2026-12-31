import { tr } from '../shared/i18n.js';
import { randomUUID } from 'node:crypto';
import type * as vscode from 'vscode';
import type { ChangeList, CommitMode, FileViewMode, SplitFile } from '../shared/protocol.js';

interface Draft {
  draftMessage: string;
  amend: boolean;
}

interface RepoUiState extends Draft {
  lists?: (ChangeList & Draft)[];
  splitFiles?: SplitFile[];
  activeListId?: string;
  selectedPaths: string[];
  hasInitializedSelection: boolean;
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
    let changed = filtered.length !== entry.selectedPaths.length;
    if (entry.splitFiles?.some((f) => !validSet.has(f.path))) {
      entry.splitFiles = entry.splitFiles.filter((f) => validSet.has(f.path));
      changed = true;
    }
    for (const list of entry.lists ?? []) {
      const paths = list.paths.filter((p) => validSet.has(p));
      if (paths.length !== list.paths.length) {
        list.paths = paths;
        changed = true;
      }
    }
    if (changed) {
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
    const split = new Map(entry.splitFiles?.map((f) => [f.path, f]));
    for (const p of paths) {
      for (const h of split.get(p)?.hunks ?? []) {
        if (h.listId === this.getActiveListId(repoId)) h.selected = selected;
      }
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

  getLists(repoId: string): ChangeList[] {
    return (this.ensureRepo(repoId).lists ?? []).map(({ id, name, paths }) => ({ id, name, paths }));
  }

  getActiveListId(repoId: string): string {
    return this.getCommitMode() === 'staged' ? 'default' : this.ensureRepo(repoId).activeListId ?? 'default';
  }

  private draft(repoId: string, id = this.getActiveListId(repoId)): Draft | undefined {
    const repo = this.ensureRepo(repoId);
    return id === 'default' ? repo : repo.lists?.find((list) => list.id === id);
  }

  applyDefaultList(name: string): void {
    if (!name) return;
    for (const [repoId, entry] of Object.entries(this.state.repos)) {
      const match = entry.lists?.find((list) => list.name === name);
      if (match && entry.activeListId !== match.id) this.activateList(repoId, match.id);
    }
  }

  activateList(repoId: string, id: string): void {
    if (!this.draft(repoId, id)) return;
    this.ensureRepo(repoId).activeListId = id;
    this.save();
  }

  validateName(repoId: string, name: string, id?: string): string | undefined {
    const value = name.trim();
    if (!value || value.length > 80) return tr('请输入 1 到 80 个字符');
    if (value === '默认列表' || value === 'Default' || this.ensureRepo(repoId).lists?.some((l) => l.id !== id && l.name === value)) {
      return tr('列表名称已存在');
    }
  }

  saveList(repoId: string, name: string, id?: string): string {
    const error = this.validateName(repoId, name, id);
    if (error) throw new Error(error);
    const repo = this.ensureRepo(repoId);
    const lists = repo.lists ??= [];
    if (id) {
      const list = lists.find((l) => l.id === id);
      if (!list) throw new Error(tr('变更列表已不存在'));
      list.name = name.trim();
    } else {
      id = randomUUID();
      lists.push({ id, name: name.trim(), paths: [], draftMessage: '', amend: false });
      repo.activeListId = id;
    }
    this.save();
    return id;
  }

  removeList(repoId: string, id: string): void {
    const repo = this.ensureRepo(repoId);
    repo.lists = repo.lists?.filter((l) => l.id !== id);
    if (repo.activeListId === id) repo.activeListId = 'default';
    for (const file of repo.splitFiles ?? []) {
      for (const h of file.hunks) if (h.listId === id) h.listId = 'default';
    }
    this.collapseSplits(repoId);
    this.save();
  }

  movePaths(repoId: string, paths: string[], id: string): void {
    if (!this.draft(repoId, id)) return;
    const moved = new Set(paths);
    const entry = this.ensureRepo(repoId);
    entry.splitFiles = entry.splitFiles?.filter((f) => !moved.has(f.path));
    for (const list of this.ensureRepo(repoId).lists ?? []) {
      list.paths = list.paths.filter((p) => !moved.has(p));
      if (list.id === id) list.paths.push(...moved);
    }
    this.activateList(repoId, id);
  }

  pathsInList(repoId: string, paths: string[], id: string): string[] {
    const lists = this.ensureRepo(repoId).lists ?? [];
    const inDefault = id === 'default';
    const assigned = new Set(inDefault ? lists.flatMap((l) => l.paths) : lists.find((l) => l.id === id)?.paths);
    const splits = new Map(this.getSplitFiles(repoId).map((f) => [f.path, f]));
    return paths.filter((p) => {
      const split = splits.get(p);
      return split ? split.hunks.some((h) => h.listId === id) : inDefault !== assigned.has(p);
    });
  }

  getSplitFiles(repoId: string): SplitFile[] {
    return this.ensureRepo(repoId).splitFiles ?? [];
  }

  moveHunk(repoId: string, path: string, keys: string[], key: string, from: string, destination: string | { name: string }): void {
    if ((typeof destination === 'string' && !this.draft(repoId, destination)) ||
      !this.pathsInList(repoId, [path], from).length) throw new Error(tr('变更列表已变化'));
    const repo = this.ensureRepo(repoId);
    const splits = repo.splitFiles ??= [];
    const existing = splits.find((f) => f.path === path);
    const hunks = existing?.hunks ?? keys.map((key) => ({ key, listId: from, selected: repo.selectedPaths.includes(path) }));
    const available = new Set(keys);
    const target = hunks.find((h) => h.key === key && h.listId === from);
    if (!target || available.size !== keys.length || hunks.length !== keys.length || hunks.some((h) => !available.has(h.key))) {
      throw new Error(tr('代码块已改变或存在完全相同的代码块，请取消拆分后重新分配'));
    }
    const to = typeof destination === 'string' ? destination : this.saveList(repoId, destination.name);
    if (!existing) splits.push({ path, hunks });
    target.listId = to;
    target.selected = true;
    repo.activeListId = to;
    this.collapseSplits(repoId);
    this.save();
  }

  consumeHunks(repoId: string, paths: string[], id: string): void {
    const selected = new Set(paths);
    for (const file of this.getSplitFiles(repoId)) {
      if (selected.has(file.path)) file.hunks = file.hunks.filter((h) => h.listId !== id);
    }
    this.collapseSplits(repoId);
    this.save();
  }

  private collapseSplits(repoId: string): void {
    const repo = this.ensureRepo(repoId);
    if (!repo.splitFiles?.length) return;
    const selected = new Set(repo.selectedPaths);
    repo.splitFiles = repo.splitFiles.filter(({ path, hunks }) => {
      const id = hunks[0]?.listId;
      if (hunks.some((h) => h.listId !== id)) return true;
      for (const list of repo.lists ?? []) {
        list.paths = list.paths.filter((p) => p !== path);
        if (list.id === id) list.paths.push(path);
      }
      if (hunks.some((h) => h.selected)) selected.add(path);
      else selected.delete(path);
      return false;
    });
    repo.selectedPaths = [...selected];
  }

  getDraftMessage(repoId: string, id?: string): string {
    return this.draft(repoId, id)?.draftMessage ?? '';
  }

  setDraftMessage(repoId: string, message: string, id?: string): void {
    const draft = this.draft(repoId, id);
    if (!draft) return;
    draft.draftMessage = message;
    this.save();
  }

  getAmend(repoId: string): boolean {
    return this.draft(repoId)?.amend ?? false;
  }

  setAmend(repoId: string, amend: boolean, id?: string): void {
    const draft = this.draft(repoId, id);
    if (!draft) return;
    draft.amend = amend;
    this.save();
  }
}
