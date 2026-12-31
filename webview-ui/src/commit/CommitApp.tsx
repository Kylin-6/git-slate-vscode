import { tr } from '../../../src/shared/i18n';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { SIDEBAR_SECTIONS } from '../../../src/shared/settings';
import type {
  CommitSidebarState,
  CommitWebviewMessage,
  ExtToCommitWebviewMessage,
  FileChange,
  GitBranchItem,
  SidebarTab,
} from '../../../src/shared/protocol';
import { getVsCodeApi } from '../common/vscodeApi';
import { applyBranchColorTheme } from '../common/branchTheme';
import { ReferenceProvider } from '../common/References';
import { wrapCommitMessage } from '../../../src/shared/commitMessage';
import { FileHunks } from './FileHunks';
import { SubmodulesPane } from './SubmodulesPane';
import { ShelfPane } from './ShelfPane';
import { FileIcon } from '../common/fileIcons';
import { buildBranchTree, type BranchTreeNode } from '../common/branchTree';
import { DropdownSelect } from '../common/DropdownSelect';
import { TimelinePane } from '../timeline/TimelinePane';
import { InspectPane } from '../inspect/InspectPane';

const vscode = getVsCodeApi<CommitWebviewMessage>();

function orderedSections(order: string[], sections: Record<string, ComponentChildren>) {
  return order.map((id) => sections[id]);
}

interface TreeNode {
  name: string;
  fullPath: string;
  children: TreeNode[];
  file?: FileChange;
}

function buildFileTree(files: FileChange[]): TreeNode[] {
  const root: TreeNode = { name: '', fullPath: '', children: [] };

  for (const file of files) {
    const parts = file.path.split('/');
    let curr = root;
    let accum = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      accum = accum ? `${accum}/${part}` : part;
      const isLeaf = i === parts.length - 1;
      if (isLeaf) {
        curr.children.push({ name: part, fullPath: accum, children: [], file });
      } else {
        let child = curr.children.find((c) => !c.file && c.name === part);
        if (!child) {
          child = { name: part, fullPath: accum, children: [] };
          curr.children.push(child);
        }
        curr = child;
      }
    }
  }

  // Compact single-child directory chains (a/b/c)
  const compact = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .map((node) => {
        if (node.file) return node;
        node.children = compact(node.children);
        while (!node.file && node.children.length === 1 && !node.children[0].file) {
          const only = node.children[0];
          node = {
            name: `${node.name}/${only.name}`,
            fullPath: only.fullPath,
            children: only.children,
          };
        }
        return node;
      })
      .sort((a, b) => {
        if (Boolean(a.file) !== Boolean(b.file)) {
          return a.file ? 1 : -1;
        }
        return a.name.localeCompare(b.name);
      });

  return compact(root.children);
}

function splitPath(filePath: string): { name: string; dir: string } {
  const idx = filePath.lastIndexOf('/');
  if (idx === -1) {
    return { name: filePath, dir: '' };
  }
  return { name: filePath.slice(idx + 1), dir: filePath.slice(0, idx) };
}

interface ContextMenuState {
  x: number;
  y: number;
  items: Array<{ label: string; action: () => void } | 'sep'>;
}

const TL_COLLAPSED_KEY = 'gitslate.timelinePaneCollapsed';
const TOP_MAX_HEIGHT_KEY = 'gitslate.sidebarTopMaxHeight';
const ACTIVE_TAB_KEY = 'gitslate.sidebarActiveTab';

function readSavedActiveTab(): SidebarTab {
  try {
    return window.localStorage.getItem(ACTIVE_TAB_KEY) === 'inspect' ? 'inspect' : 'changes';
  } catch {
    return 'changes';
  }
}

function readSavedTimelineCollapsed(): boolean {
  try {
    return window.localStorage.getItem(TL_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function readSavedTopMaxHeight(): number | null {
  try {
    const raw = window.localStorage.getItem(TOP_MAX_HEIGHT_KEY);
    if (!raw) return null;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 48 && n <= 1200) return n;
  } catch {
    // ignore storage errors
  }
  return null;
}

export function CommitApp() {
  const [state, setState] = useState<CommitSidebarState | null>(null);
  const [activeTab, setActiveTab] = useState<SidebarTab>(readSavedActiveTab);
  const [draft, setDraft] = useState('');
  const draftInput = useRef<HTMLTextAreaElement>(null);
  const previousDefaults = useRef<string>();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ branches: true });
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [branchQuery, setBranchQuery] = useState('');
  const [showBranchSearch, setShowBranchSearch] = useState(false);
  const [remoteBranchesOpen, setRemoteBranchesOpen] = useState(false);
  const [collapsedBranchDirs, setCollapsedBranchDirs] = useState<Record<string, boolean>>({});
  const [timelineCollapsed, setTimelineCollapsed] = useState<boolean>(readSavedTimelineCollapsed);
  const [topMaxHeight, setTopMaxHeight] = useState<number | null>(readSavedTopMaxHeight);
  const [resizingTimeline, setResizingTimeline] = useState(false);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [toast, setToast] = useState<{ level: 'info' | 'error'; text: string } | null>(null);
  const sidebarBodyRef = useRef<HTMLDivElement | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const toastTimer = useRef<number | null>(null);
  const [expandedFile, setExpandedFile] = useState('');
  const draggedFile = useRef<{ repoId: string; path: string } | null>(null);
  const [dropId, setDropId] = useState('');
  const pendingDraft = useRef<{ repoId: string; listId: string; message: string; timer: number } | null>(null);

  const flushDraft = () => {
    const pending = pendingDraft.current;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingDraft.current = null;
    vscode.postMessage({ type: 'updateDraft', repoId: pending.repoId, listId: pending.listId, message: pending.message });
  };

  const toggleTimelineCollapsed = () => {
    setTimelineCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(TL_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const startTimelineResize = (e: MouseEvent) => {
    if (timelineCollapsed) return;
    e.preventDefault();
    const startY = e.clientY;
    const startTopH = scrollAreaRef.current?.getBoundingClientRect().height ?? 180;
    const bodyH = sidebarBodyRef.current?.clientHeight ?? window.innerHeight - 240;
    const clampTop = (raw: number) => {
      const maxTop = Math.max(72, bodyH - 96);
      return Math.max(48, Math.min(maxTop, Math.round(raw)));
    };
    setResizingTimeline(true);

    const onMove = (ev: MouseEvent) => {
      setTopMaxHeight(clampTop(startTopH + (ev.clientY - startY)));
    };

    const onUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setResizingTimeline(false);
      const finalTop = clampTop(startTopH + (ev.clientY - startY));
      setTopMaxHeight(finalTop);
      try {
        window.localStorage.setItem(TOP_MAX_HEIGHT_KEY, String(finalTop));
      } catch {
        // ignore
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const resetTimelineSplit = () => {
    setTopMaxHeight(null);
    try {
      window.localStorage.removeItem(TOP_MAX_HEIGHT_KEY);
    } catch {
      // ignore
    }
  };

  const switchTab = (tab: SidebarTab) => {
    setActiveTab(tab);
    try {
      window.localStorage.setItem(ACTIVE_TAB_KEY, tab);
    } catch {
      // ignore
    }
    vscode.postMessage({ type: 'inspectSetActive', active: tab === 'inspect' });
  };

  useLayoutEffect(() => {
    const onMsg = (ev: MessageEvent<ExtToCommitWebviewMessage>) => {
      const msg = ev.data;
      if (msg.type === 'state') {
        const defaults = msg.state.sidebarVisibility.collapsedSections;
        if (defaults && defaults.join() !== previousDefaults.current) {
          previousDefaults.current = defaults.join();
          setCollapsed((prev) => ({
            ...prev,
            ...Object.fromEntries(SIDEBAR_SECTIONS.map((id) => [id, defaults.includes(id)])),
          }));
        }
        setState(msg.state);
        if (pendingDraft.current?.repoId !== msg.state.activeRepoId ||
            pendingDraft.current?.listId !== msg.state.activeListId) {
          flushDraft();
          setDraft(msg.state.draftMessage);
        }
      } else if (msg.type === 'inspectPatch') {
        setState((prev) =>
          prev ? { ...prev, inspect: { ...prev.inspect, ...msg.changes } } : prev,
        );
      } else if (msg.type === 'switchTab') {
        setActiveTab(msg.tab);
        try {
          window.localStorage.setItem(ACTIVE_TAB_KEY, msg.tab);
        } catch {
          // ignore
        }
        vscode.postMessage({ type: 'inspectSetActive', active: msg.tab === 'inspect' });
      } else if (msg.type === 'toast') {
        setToast({ level: msg.level, text: msg.text });
        if (toastTimer.current) window.clearTimeout(toastTimer.current);
        toastTimer.current = window.setTimeout(() => setToast(null), 3200);
      }
    };
    window.addEventListener('message', onMsg);
    vscode.postMessage({ type: 'ready' });
    if (readSavedActiveTab() === 'inspect') {
      vscode.postMessage({ type: 'inspectSetActive', active: true });
    }
    return () => {
      flushDraft();
      window.removeEventListener('message', onMsg);
    };
  }, []);

  useEffect(() => {
    applyBranchColorTheme(state?.branchColorTheme);
  }, [state?.branchColorTheme]);

  // Press Tab (outside text inputs/textareas) to switch between 变更 and 透视 tabs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target &&
        ((target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'checkbox') ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTextInput) {
        return;
      }
      if (!state || state.repos.length === 0 || !state.sidebarVisibility.inspectTab) return;
      e.preventDefault();
      switchTab(activeTab === 'changes' ? 'inspect' : 'changes');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, state?.repos.length, state?.sidebarVisibility.inspectTab]);

  useEffect(() => {
    if (state && !state.sidebarVisibility.inspectTab && activeTab === 'inspect') {
      switchTab('changes');
    }
  }, [state?.sidebarVisibility.inspectTab, activeTab]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  const selectedSet = useMemo(() => new Set(state?.selectedPaths ?? []), [state?.selectedPaths]);
  const splits = useMemo(() => new Map(state?.commitMode === 'changelist'
    ? state.splitFiles?.map((s) => [s.path, s]) : []), [state?.splitFiles, state?.commitMode]);
  const isSelected = (p: string, id = 'default') =>
    splits.get(p)?.hunks.some((h) => h.listId === id && h.selected) ?? selectedSet.has(p);
  const changes = state?.snapshot?.changes;
  const lists = useMemo(() => {
    if (!state?.lists?.length || !state.snapshot || state.commitMode !== 'changelist') return [];
    const owner = new Map<string, string>();
    const files = new Map<string, FileChange[]>([['default', []]]);
    for (const list of state.lists) {
      files.set(list.id, []);
      for (const p of list.paths) owner.set(p, list.id);
    }
    for (const file of [...state.snapshot.changes, ...state.snapshot.untracked]) {
      const split = splits.get(file.path);
      if (split) {
        for (const id of new Set(split.hunks.map((h) => h.listId))) files.get(id)?.push(file);
      } else {
        files.get(owner.get(file.path) ?? 'default')!.push(file);
      }
    }
    return [{ id: 'default', name: tr('默认列表') }, ...state.lists]
      .map(({ id, name }) => ({ id, name, files: files.get(id)! }));
  }, [state?.lists, state?.snapshot, state?.commitMode, splits]);
  const stagedFiles = useMemo(() => changes?.filter((f) => f.staged) ?? [], [changes]);
  const unstagedFiles = useMemo(() => changes?.filter((f) => f.unstaged) ?? [], [changes]);

  const branchQueryLower = branchQuery.trim().toLowerCase();
  const localBranches = state?.snapshot?.localBranches ?? [];
  const remoteBranches = state?.snapshot?.remoteBranches ?? [];

  const filteredLocalBranches = useMemo(
    () =>
      branchQueryLower
        ? localBranches.filter((b) => b.name.toLowerCase().includes(branchQueryLower))
        : localBranches,
    [localBranches, branchQueryLower],
  );

  const filteredRemoteBranches = useMemo(
    () =>
      branchQueryLower
        ? remoteBranches.filter((b) => b.name.toLowerCase().includes(branchQueryLower))
        : remoteBranches,
    [remoteBranches, branchQueryLower],
  );

  const localBranchTree = useMemo(
    () => buildBranchTree(filteredLocalBranches),
    [filteredLocalBranches],
  );
  const remoteBranchTree = useMemo(
    () => buildBranchTree(filteredRemoteBranches),
    [filteredRemoteBranches],
  );

  if (!state) {
    return <div class="wg-empty">{tr('正在加载仓库状态...')}</div>;
  }

  const { snapshot } = state;

  const toggleSection = (key: string) =>
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));

  const openMenu = (e: MouseEvent, items: ContextMenuState['items']) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 176);
    const y = Math.min(e.clientY, window.innerHeight - items.length * 28 - 16);
    setMenu({ x: Math.max(4, x), y: Math.max(4, y), items });
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!state.activeRepoId) return;
    if (pendingDraft.current) window.clearTimeout(pendingDraft.current.timer);
    pendingDraft.current = {
      repoId: state.activeRepoId,
      listId: state.activeListId,
      message: val,
      timer: window.setTimeout(flushDraft, 200),
    };
  };

  const changeList = (
    action: Extract<CommitWebviewMessage, { type: 'changeList' }>['action'],
    listId?: string, paths?: string[],
  ) => {
    if (!state.activeRepoId) return;
    flushDraft();
    vscode.postMessage({ type: 'changeList', repoId: state.activeRepoId, action, listId, paths });
  };

  const activeList = lists.find((l) => l.id === state.activeListId);
  const commitPaths = activeList
    ? activeList.files.filter((f) => isSelected(f.path, activeList.id)).map((f) => f.path)
    : state.selectedPaths;
  const commitCount =
    state.commitMode === 'changelist' ? commitPaths.length : stagedFiles.length;
  const blockedReason = state.commitMode === 'changelist' && snapshot?.operationState
    ? tr('{0}，请先使用操作栏继续或中止', snapshot.operationState.label)
    : snapshot?.changes.some((f) => f.conflicted) ? tr('请先解决冲突') : '';
  const canCommit =
    Boolean(snapshot) && !blockedReason &&
    !state.busy &&
    draft.trim().length > 0 &&
    (state.amend || commitCount > 0);

  const triggerCommit = (push: boolean) => {
    if (!canCommit || !snapshot) return;
    flushDraft();
    vscode.postMessage({
      type: 'commit',
      repoId: snapshot.repoId,
      listId: state.activeListId,
      headOid: snapshot.headOid,
      branch: snapshot.isDetached ? null : snapshot.branch,
      mode: state.commitMode,
      message: draft,
      push,
      amend: state.amend,
      paths: commitPaths,
    });
  };

  const toggleCommitMode = () => {
    flushDraft();
    vscode.postMessage({
      type: 'setCommitMode',
      mode: state.commitMode === 'changelist' ? 'staged' : 'changelist',
    });
  };

  const openMoreMenu = (e: MouseEvent) => {
    openMenu(e, [
      {
        label:
          state.commitMode === 'changelist'
            ? tr('切换为：传统暂存区模式')
            : tr('切换为：勾选直接提交 (Changelist)'),
        action: toggleCommitMode,
      },
      'sep',
      ...(state.commitMode === 'changelist' ? [
        { label: tr('新建变更列表…'), action: () => changeList('create') },
        ...(commitPaths.length ? [{
          label: tr('移动勾选的 {0} 个文件…', commitPaths.length),
          action: () => changeList('move', undefined, commitPaths),
        }] : []),
      ] : []),
      { label: tr('管理子模块…'), action: () => {
        if (state.activeRepoId) vscode.postMessage({ type: 'submodules', repoId: state.activeRepoId, action: 'manage' });
      } },
      { label: tr('导入 Git 补丁…'), action: () => vscode.postMessage({ type: 'importPatch' }) },
      { label: tr('新建分支...'), action: () => vscode.postMessage({ type: 'branchCreate' }) },
      { label: tr('新建工作树...'), action: () => vscode.postMessage({ type: 'createWorktree' }) },
      { label: tr('清理失效工作树 (Prune)'), action: () => vscode.postMessage({ type: 'pruneWorktrees' }) },
    ]);
  };

  const renderSyncButtons = () => {
    if (!snapshot) return null;
    const canPull = !snapshot.isDetached && Boolean(snapshot.upstream);
    const needPublish = !snapshot.isDetached && !snapshot.upstream;

    return (
      <div class="wg-sync-group">
        <button
          class="wg-sync-pill"
          disabled={state.busy}
          title={tr('抓取远程最新状态 (Fetch)')}
          onClick={() => vscode.postMessage({ type: 'syncAction', action: 'fetch' })}
        >
          <i class="codicon codicon-cloud-download" />
          <span class="wg-sync-label">{tr('抓取')}</span>
        </button>

        <button
          class={`wg-sync-pill${snapshot.behind > 0 ? ' pull-pending' : ''}`}
          disabled={state.busy || !canPull}
          title={
            snapshot.isDetached
              ? tr('当前处于游离 HEAD 状态，无法拉取')
              : !snapshot.upstream
                ? tr('当前分支尚未关联远程分支')
                : snapshot.behind > 0
                  ? tr('从 {0} 拉取 {1} 个提交 (Pull)', snapshot.upstream, snapshot.behind)
                  : tr('从 {0} 拉取 (Pull)', snapshot.upstream)
          }
          onClick={() => vscode.postMessage({ type: 'syncAction', action: 'pull' })}
        >
          <i class="codicon codicon-arrow-down" />
          {snapshot.behind > 0 && <span class="wg-sync-count">{snapshot.behind}</span>}
          <span class="wg-sync-label">{tr('拉取')}</span>
        </button>

        {needPublish ? (
          <button
            class="wg-sync-pill push-pending"
            disabled={state.busy}
            title={tr('发布当前分支到远程仓库 (Publish Branch)')}
            onClick={() => vscode.postMessage({ type: 'syncAction', action: 'publish' })}
          >
            <i class="codicon codicon-cloud-upload" />
            <span class="wg-sync-label">{tr('发布')}</span>
          </button>
        ) : (
          <button
            class={`wg-sync-pill${snapshot.ahead > 0 ? ' push-pending' : ''}`}
            disabled={state.busy || snapshot.isDetached}
            title={
              snapshot.isDetached
                ? tr('当前处于游离 HEAD 状态，无法推送')
                : snapshot.ahead > 0
                  ? tr('推送 {0} 个提交到 {1} (Push)', snapshot.ahead, snapshot.upstream ?? tr('远程'))
                  : tr('推送到 {0} (Push)', snapshot.upstream ?? tr('远程'))
            }
            onClick={() => vscode.postMessage({ type: 'syncAction', action: 'push' })}
          >
            <i class="codicon codicon-arrow-up" />
            {snapshot.ahead > 0 && <span class="wg-sync-count">{snapshot.ahead}</span>}
            <span class="wg-sync-label">{tr('推送')}</span>
          </button>
        )}
      </div>
    );
  };

  const togglePaths = (paths: string[], selected: boolean, listId = 'default') => {
    if (!state.activeRepoId) return;
    if (listId !== state.activeListId) flushDraft();
    vscode.postMessage({ type: 'toggleSelect', repoId: state.activeRepoId, listId, paths, selected });
  };

  const renderFileRow = (
    file: FileChange,
    opts: { listId?: string; showCheckbox: boolean; isStagedGroup?: boolean; indentPx?: number; compactName?: boolean },
  ) => {
    const { name, dir } = splitPath(file.path);
    const checked = isSelected(file.path, opts.listId);
    const split = splits.get(file.path);
    const rowKey = `${state.activeRepoId}:${opts.listId ?? ''}:${opts.isStagedGroup ? 'S' : 'W'}:${file.path}`;
    const canExpand = !file.untracked && !file.isBinary && !file.conflicted && file.status === 'M';
    const expanded = canExpand && rowKey === expandedFile;

    const onContextMenu = (e: MouseEvent) => {
      const items: ContextMenuState['items'] = [
        {
          label: tr('打开合并差异'),
          action: () =>
            vscode.postMessage({
              type: 'openCombinedDiff',
              focusPath: file.path,
              stagedOnly: opts.isStagedGroup,
            }),
        },
        { label: tr('打开源文件'), action: () => vscode.postMessage({ type: 'openFile', path: file.path }) },
        {
          label: tr('查看文件历史'),
          action: () => vscode.postMessage({ type: 'openFileHistory', path: file.path }),
        },
        'sep',
      ];
      if (opts.showCheckbox) {
        if (split) items.push({
          label: tr('取消拆分，整文件归入此列表'),
          action: () => changeList('move', opts.listId, [file.path]),
        });
        items.push(
          { label: split ? tr('整文件移至变更列表…') : tr('移至变更列表…'), action: () => changeList('move', undefined, [file.path]) },
          { label: split ? tr('搁置本组代码块…') : tr('搁置此文件…'), action: () => changeList('shelve', opts.listId, [file.path]) },
          { label: split ? tr('导出本组代码块补丁…') : tr('导出此文件补丁…'), action: () => changeList('export', opts.listId, [file.path]) },
        );
      }
      if (split) {
        items.push('sep', { label: tr('复制相对路径'), action: () => vscode.postMessage({ type: 'copyText', text: file.path }) });
        openMenu(e, items);
        return;
      }
      if (opts.isStagedGroup) {
        items.push({
          label: tr('取消暂存'),
          action: () => vscode.postMessage({ type: 'unstagePaths', paths: [file.path] }),
        });
      } else {
        items.push({
          label: tr('暂存更改'),
          action: () => vscode.postMessage({ type: 'stagePaths', paths: [file.path] }),
        });
      }
      items.push({
        label: file.untracked ? tr('删除未跟踪文件') : tr('丢弃更改'),
        action: () =>
          vscode.postMessage({
            type: 'discardPaths',
            paths: [file.path],
            untracked: file.untracked,
          }),
      });
      if (file.untracked) {
        items.push({
          label: tr('加入 .gitignore'),
          action: () => vscode.postMessage({ type: 'addToGitignore', path: file.path }),
        });
      }
      items.push('sep', {
        label: tr('复制相对路径'),
        action: () => vscode.postMessage({ type: 'copyText', text: file.path }),
      });
      openMenu(e, items);
    };

    return (
      <div key={rowKey}>
      <div
        class="wg-file-row"
        draggable={Boolean(opts.listId)}
        onDragStart={(e) => {
          if (!opts.listId || !state.activeRepoId || !e.dataTransfer) return;
          draggedFile.current = { repoId: state.activeRepoId, path: file.path };
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-gitslate-file', file.path);
        }}
        onDragEnd={() => { draggedFile.current = null; setDropId(''); }}
        style={opts.indentPx ? { paddingLeft: `${opts.indentPx}px` } : undefined}
        title={file.origPath ? `${file.origPath} → ${file.path}` : file.path}
        onClick={() =>
          vscode.postMessage({
            type: 'openCombinedDiff',
            focusPath: file.path,
            stagedOnly: opts.isStagedGroup,
          })
        }
        onContextMenu={onContextMenu}
      >
        {canExpand ? (
          <button
            class="wg-file-expand" aria-expanded={expanded}
            title={expanded ? tr('收起代码块') : tr('展开代码块')}
            onClick={(e) => { e.stopPropagation(); setExpandedFile(expanded ? '' : rowKey); }}
          >
            <i class={`codicon codicon-chevron-${expanded ? 'down' : 'right'}`} />
          </button>
        ) : <span class="wg-file-expand" />}
        {opts.showCheckbox && (
          <input
            type="checkbox"
            class="wg-checkbox"
            checked={checked}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => togglePaths([file.path], e.currentTarget.checked, opts.listId)}
          />
        )}
        <FileIcon path={file.path} />
        <div class="wg-file-main">
          <span class="wg-file-name">{name}</span>
          {opts.listId && file.untracked && <span class="wg-stat-add" title={tr('未跟踪文件')}>U</span>}
          {!opts.compactName && dir && <span class="wg-file-dir">{dir}</span>}
        </div>
        <div class="wg-file-stats">
          {split ? (
            <span class="wg-current-list">{tr('{0} 块', split.hunks.filter((h) => h.listId === opts.listId).length)}</span>
          ) : file.isBinary ? (
            <span class="wg-file-dir">BIN</span>
          ) : (
            <>
              {file.additions > 0 && <span class="wg-stat-add">+{file.additions}</span>}
              {file.deletions > 0 && <span class="wg-stat-del">-{file.deletions}</span>}
            </>
          )}
        </div>
        <div class="wg-file-hover-actions" onClick={(e) => e.stopPropagation()}>
          <button
            class="wg-icon-btn"
            title={tr('打开源文件')}
            onClick={() => vscode.postMessage({ type: 'openFile', path: file.path })}
          >
            <i class="codicon codicon-go-to-file" />
          </button>
          {state.commitMode === 'staged' && (
            <button
              class="wg-icon-btn"
              title={opts.isStagedGroup ? tr('取消暂存') : tr('暂存')}
              onClick={() =>
                vscode.postMessage({
                  type: opts.isStagedGroup ? 'unstagePaths' : 'stagePaths',
                  paths: [file.path],
                })
              }
            >
              <i class={`codicon ${opts.isStagedGroup ? 'codicon-remove' : 'codicon-add'}`} />
            </button>
          )}
          {!opts.isStagedGroup && !split && (
            <button
              class="wg-icon-btn"
              title={file.untracked ? tr('删除文件') : tr('丢弃更改')}
              onClick={() =>
                vscode.postMessage({
                  type: 'discardPaths',
                  paths: [file.path],
                  untracked: file.untracked,
                })
              }
            >
              <i class="codicon codicon-discard" />
            </button>
          )}
        </div>
        <span class={`wg-file-status wg-status-${file.status}`}>{file.status}</span>
      </div>
      {expanded && snapshot && (
        <FileHunks repoId={snapshot.repoId} path={file.path} staged={opts.isStagedGroup}
          listId={opts.showCheckbox ? opts.listId ?? 'default' : undefined} split={split}
          beforeMove={flushDraft} previewLines={state.hunkPreviewLines} busy={state.busy} updatedAt={snapshot.updatedAt} />
      )}
      </div>
    );
  };

  const renderTreeNodes = (
    nodes: TreeNode[],
    depth: number,
    opts: { listId?: string; showCheckbox: boolean; isStagedGroup?: boolean },
  ) => {
    return nodes.map((node) => {
      if (node.file) {
        return renderFileRow(node.file, {
          ...opts,
          indentPx: 12 + depth * 12,
          compactName: true,
        });
      }
      const dirKey = `${opts.listId ?? ''}:${opts.isStagedGroup ? 'S' : 'W'}:${node.fullPath}`;
      const isClosed = Boolean(collapsedDirs[dirKey]);
      return (
        <div key={dirKey}>
          <div
            class="wg-tree-dir"
            style={{ paddingLeft: `${10 + depth * 12}px` }}
            onClick={() =>
              setCollapsedDirs((prev) => ({ ...prev, [dirKey]: !prev[dirKey] }))
            }
          >
            <i class={`codicon ${isClosed ? 'codicon-chevron-right' : 'codicon-chevron-down'}`} />
            <i class="codicon codicon-folder" />
            <span>{node.name}</span>
          </div>
          {!isClosed && renderTreeNodes(node.children, depth + 1, opts)}
        </div>
      );
    });
  };

  const renderFileSection = (
    sectionKey: string,
    title: string,
    files: FileChange[],
    opts: { listId?: string; showCheckbox: boolean; isStagedGroup?: boolean; emptyText?: string },
  ) => {
    const isClosed = Boolean(collapsed[sectionKey]);
    const paths = files.map((f) => f.path);
    const selectedInGroup = paths.filter((p) => isSelected(p, opts.listId)).length;
    const allSelected = paths.length > 0 && selectedInGroup === paths.length;
    const someSelected = selectedInGroup > 0 && selectedInGroup < paths.length;

    const hasSplit = paths.some((p) => splits.has(p));
    const addSum = hasSplit ? 0 : files.reduce((s, f) => s + f.additions, 0);
    const delSum = hasSplit ? 0 : files.reduce((s, f) => s + f.deletions, 0);

    const id = opts.listId;
    const active = id && state.activeListId === id;
    const listMenu = (e: MouseEvent) => {
      const items: ContextMenuState['items'] = [];
      if (id && !active) items.push({ label: tr('设为当前列表'), action: () => changeList('activate', id) });
      items.push({ label: tr('新建变更列表…'), action: () => changeList('create') });
      const selected = paths.filter((p) => isSelected(p, id));
      if (selected.length) items.push({
        label: tr('移动勾选的 {0} 个文件…', selected.length),
        action: () => changeList('move', undefined, selected),
      });
      if (selected.length) items.push(
        { label: tr('搁置勾选的 {0} 个文件…', selected.length), action: () => changeList('shelve', id, selected) },
        { label: tr('导出勾选文件的补丁…'), action: () => changeList('export', id, selected) },
      );
      if (paths.length) {
        items.push({ label: tr('导出整个列表的补丁…'), action: () => changeList('export', id ?? 'default') });
        items.push({ label: tr('贮藏整个列表…'), action: () => changeList('stash', id ?? 'default') });
      }
      if (id && id !== 'default') {
        items.push('sep', { label: tr('重命名…'), action: () => changeList('rename', id) },
          { label: tr('删除列表…'), action: () => changeList('remove', id) });
      }
      openMenu(e, items);
    };

    return (
      <div
        class={`wg-section${id && dropId === id ? ' wg-list-drop' : ''}`}
        key={sectionKey}
        onDragOver={(e) => {
          if (!id || draggedFile.current?.repoId !== state.activeRepoId) return;
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
          setDropId(id);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropId('');
        }}
        onDrop={(e) => {
          if (!id || !draggedFile.current || draggedFile.current.repoId !== state.activeRepoId) return;
          e.preventDefault();
          changeList('move', id, [draggedFile.current.path]);
          draggedFile.current = null;
          setDropId('');
        }}
      >
        <div
          class={`wg-section-header${active ? ' wg-list-active' : ''}`}
          onContextMenu={opts.showCheckbox ? listMenu : undefined}
          onClick={() => {
            if (id && !active) changeList('activate', id);
            if (!id || active || isClosed) toggleSection(sectionKey);
          }}
        >
          <i
            class={`codicon ${isClosed ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
            onClick={(e) => { e.stopPropagation(); toggleSection(sectionKey); }}
          />
          {opts.showCheckbox && files.length > 0 && (
            <input
              type="checkbox"
              class="wg-checkbox"
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = someSelected;
              }}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => togglePaths(paths, e.currentTarget.checked, id)}
            />
          )}
          <span class="wg-section-title" title={id ? tr('{0} · 单击切换到此列表', title) : title}>{title}</span>
          <div class="wg-section-meta">
            {addSum > 0 && <span class="wg-stat-add">+{addSum}</span>}
            {delSum > 0 && <span class="wg-stat-del">-{delSum}</span>}
            {!opts.showCheckbox && files.length > 0 && (
              <button
                class="wg-icon-btn"
                title={opts.isStagedGroup ? tr('全部取消暂存') : tr('全部暂存')}
                onClick={(e) => {
                  e.stopPropagation();
                  vscode.postMessage({
                    type: opts.isStagedGroup ? 'unstagePaths' : 'stagePaths',
                    paths,
                  });
                }}
              >
                <i class={`codicon ${opts.isStagedGroup ? 'codicon-remove' : 'codicon-add'}`} />
              </button>
            )}
            {opts.showCheckbox && sectionKey !== 'untracked' && (
              <button class="wg-icon-btn" title={tr('变更列表操作')} onClick={listMenu}>
                <i class={`codicon ${id ? 'codicon-more' : 'codicon-list-selection'}`} />
              </button>
            )}
            <span class="wg-count-badge">{files.length}</span>
          </div>
        </div>
        {!isClosed &&
          (files.length > 0 ? (
            state.viewMode === 'tree'
              ? renderTreeNodes(buildFileTree(files), 0, opts)
              : files.map((f) => renderFileRow(f, opts))
          ) : (
            opts.emptyText && <div class="wg-empty-inline">{opts.emptyText}</div>
          ))}
      </div>
    );
  };

  return (
    <ReferenceProvider values={state.autolinks}>
    <div class={`wg-commit-root${resizingTimeline ? ' resizing-tl' : ''}`}>
      <div class="wg-topbar">
        {state.repos.length > 1 ? (
          <DropdownSelect
            className="wg-repo-dd"
            value={state.activeRepoId ?? ''}
            options={state.repos.map((r) => ({
              value: r.id,
              label: r.name,
              icon: 'codicon-repo',
            }))}
            triggerIcon="codicon-repo"
            searchable={state.repos.length > 6}
            searchPlaceholder={tr('筛选仓库...')}
            title={snapshot?.repoRoot ?? tr('切换 Git 仓库')}
            minMenuWidth={190}
            onChange={(repoId) => {
              flushDraft();
              vscode.postMessage({ type: 'selectRepo', repoId });
            }}
          />
        ) : (
          <div class="wg-repo-title" title={snapshot?.repoRoot}>
            <i class="codicon codicon-repo" />
            <span>{snapshot?.repoName ?? (state.activeRepoId ? tr('正在读取仓库…') : tr('未检测到 Git 仓库'))}</span>
          </div>
        )}
        <div class="wg-topbar-actions">
          <button
            class="wg-icon-btn"
            title={activeTab === 'inspect' ? tr('刷新文件透视') : tr('刷新')}
            disabled={state.busy}
            onClick={() =>
              vscode.postMessage({
                type: activeTab === 'inspect' ? 'inspectRefresh' : 'refresh',
              })
            }
          >
            <i class="codicon codicon-refresh" />
          </button>
          <button
            class="wg-icon-btn"
            title={tr('打开合并差异 (Combined Diff)')}
            disabled={!snapshot}
            onClick={() => vscode.postMessage({ type: 'openCombinedDiff' })}
          >
            <i class="codicon codicon-diff-multiple" />
          </button>
          <button
            class="wg-icon-btn"
            title={tr('打开 Git 日志')}
            disabled={!snapshot}
            onClick={() => vscode.postMessage({ type: 'openGitLog' })}
          >
            <i class="codicon codicon-git-commit" />
          </button>
          {activeTab === 'changes' && (
            <button
              class="wg-icon-btn"
              title={state.viewMode === 'tree' ? tr('切换为平铺列表') : tr('切换为目录树')}
              onClick={() =>
                vscode.postMessage({
                  type: 'setViewMode',
                  mode: state.viewMode === 'tree' ? 'flat' : 'tree',
                })
              }
            >
              <i
                class={`codicon ${state.viewMode === 'tree' ? 'codicon-list-tree' : 'codicon-list-flat'}`}
              />
            </button>
          )}
          <button
            class="wg-icon-btn"
            title={tr('GitSlate 设置')}
            onClick={() => vscode.postMessage({ type: 'openSettings' })}
          >
            <i class="codicon codicon-settings-gear" />
          </button>
          <button class="wg-icon-btn" title={tr('更多操作')} onClick={openMoreMenu}>
            <i class="codicon codicon-ellipsis" />
          </button>
        </div>
      </div>

      {state.repos.length > 0 && state.sidebarVisibility.inspectTab && (
        <div class="wg-sidebar-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={activeTab === 'changes'}
            class={`wg-sidebar-tab${activeTab === 'changes' ? ' active' : ''}`}
            title={tr('提交、变更、工作树与时间线（按 Tab 切换）')}
            onClick={() => switchTab('changes')}
          >
            <i class="codicon codicon-source-control" />
            <span>{tr('变更')}</span>
            {snapshot && snapshot.changes.length + snapshot.untracked.length > 0 && (
              <span class="wg-tab-count">
                {snapshot.changes.length + snapshot.untracked.length}
              </span>
            )}
          </button>
          <button
            role="tab"
            aria-selected={activeTab === 'inspect'}
            class={`wg-sidebar-tab${activeTab === 'inspect' ? ' active' : ''}`}
            title={tr('当前文件透视：光标行溯源、代码归属、演变脉冲与时光机（按 Tab 切换）')}
            onClick={() => switchTab('inspect')}
          >
            <i class="codicon codicon-telescope" />
            <span>{tr('透视')}</span>
            {state.inspect.pinned && (
              <span class="wg-tab-pin-dot" title={tr('已锁定当前透视文件')} />
            )}
          </button>
        </div>
      )}

      {state.busy && <div class="wg-busy-bar" title={state.busyMessage} />}

      {activeTab === 'inspect' && state.repos.length > 0 && state.sidebarVisibility.inspectTab ? (
        <InspectPane
          inspect={state.inspect}
          busy={state.busy}
          postMessage={(msg) => vscode.postMessage(msg)}
          onOpenMenu={openMenu}
        />
      ) : !snapshot && state.activeRepoId ? (
        <div class="wg-empty">{tr('正在读取仓库状态…')}</div>
      ) : !snapshot ? (
        <div class="wg-empty">
          {tr('当前工作区未发现 Git 仓库。')}
          <br />
          {tr('打开包含 ')}<code>.git</code>{tr(' 的文件夹后会自动加载。')}
          <br />
          <button class="wg-btn-secondary" onClick={() => vscode.postMessage({ type: 'openGuide' })}>
            {tr('打开快速入门')}
          </button>
        </div>
      ) : (
        <>
          <div class="wg-branch-bar">
            <div
              class="wg-branch-name clickable"
              title={tr('当前分支: {0}（点击快速切换）', snapshot.branch)}
              onClick={() => vscode.postMessage({ type: 'switchBranchQuickPick' })}
            >
              <i class="codicon codicon-git-branch" />
              <span class="wg-branch-text">{snapshot.branch}</span>
            </div>
            {renderSyncButtons()}
          </div>

          <div class="wg-sidebar-body" ref={sidebarBodyRef}>
            <div
              ref={scrollAreaRef}
              class={`wg-scroll-area${state.sidebarVisibility.timeline && !timelineCollapsed ? ' with-timeline' : ''}`}
              style={
                !state.sidebarVisibility.timeline || timelineCollapsed
                  ? undefined
                  : {
                      maxHeight:
                        topMaxHeight !== null
                          ? `min(${topMaxHeight}px, calc(100% - 96px))`
                          : '52%',
                    }
              }
            >
            {(snapshot.operationState || snapshot.changes.some((c) => c.conflicted)) && (
              <div class="wg-conflict-banner">
                <div class="wg-conflict-head">
                  <i class="codicon codicon-warning" />
                  <span class="wg-conflict-title">
                    {snapshot.operationState?.label ?? tr('存在合并冲突')}
                  </span>
                  {snapshot.changes.filter((c) => c.conflicted).length > 0 && (
                    <span class="wg-conflict-badge">
                      {tr('{0} 冲突', snapshot.changes.filter((c) => c.conflicted).length)}
                    </span>
                  )}
                </div>
                {snapshot.operationState && (
                  <div class="wg-conflict-actions">
                    <button
                      class="wg-mini-btn primary"
                      disabled={
                        state.busy || snapshot.changes.some((c) => c.conflicted)
                      }
                      title={tr('解决全部冲突后继续')}
                      onClick={() =>
                        vscode.postMessage({
                          type: 'conflictAction',
                          opType: snapshot.operationState!.type,
                          action: 'continue',
                        })
                      }
                    >
                      {tr('继续')}
                    </button>
                    {snapshot.operationState.canSkip && (
                      <button
                        class="wg-mini-btn"
                        disabled={state.busy}
                        onClick={() =>
                          vscode.postMessage({
                            type: 'conflictAction',
                            opType: snapshot.operationState!.type,
                            action: 'skip',
                          })
                        }
                      >
                        {tr('跳过')}
                      </button>
                    )}
                    <button
                      class="wg-mini-btn danger"
                      disabled={state.busy}
                      onClick={() =>
                        vscode.postMessage({
                          type: 'conflictAction',
                          opType: snapshot.operationState!.type,
                          action: 'abort',
                        })
                      }
                    >
                      {tr('中止')}
                    </button>
                  </div>
                )}
                {snapshot.changes.filter((c) => c.conflicted).length > 0 && (
                  <div class="wg-conflict-files">
                    {snapshot.changes
                      .filter((c) => c.conflicted)
                      .map((cf) => {
                        const { name, dir } = splitPath(cf.path);
                        return (
                          <div
                            key={`cf:${cf.path}`}
                            class="wg-conflict-file-row"
                            title={tr('点击调用原生三路合并编辑器处理 {0}', cf.path)}
                            onClick={() =>
                              vscode.postMessage({ type: 'openMergeEditor', path: cf.path })
                            }
                          >
                            <FileIcon path={cf.path} />
                            <div class="wg-file-main">
                              <span class="wg-file-name">{name}</span>
                              {dir && <span class="wg-file-dir">{dir}</span>}
                            </div>
                            <span class="wg-conflict-open-hint">{tr('合并')}</span>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            )}

            {lists.length > 0 ? lists.map((l) =>
              renderFileSection(l.id, l.name, l.files, {
                showCheckbox: true, listId: l.id, emptyText: tr('拖入文件或右键移动到此列表'),
              }),
            ) : state.commitMode === 'changelist' ? (
              <>
                {renderFileSection('changes', tr('更改'), snapshot.changes, {
                  showCheckbox: true,
                  emptyText:
                    snapshot.changes.length === 0 && snapshot.untracked.length === 0
                      ? tr('工作区干净，没有未提交的更改')
                      : undefined,
                })}
                {snapshot.untracked.length > 0 &&
                  renderFileSection('untracked', tr('未跟踪文件'), snapshot.untracked, {
                    showCheckbox: true,
                  })}
              </>
            ) : (
              <>
                {stagedFiles.length > 0 &&
                  renderFileSection('staged', tr('已暂存的更改'), stagedFiles, {
                    showCheckbox: false,
                    isStagedGroup: true,
                  })}
                {renderFileSection('unstaged', tr('未暂存的更改'), unstagedFiles, {
                  showCheckbox: false,
                  isStagedGroup: false,
                  emptyText:
                    snapshot.changes.length === 0 && snapshot.untracked.length === 0
                      ? tr('工作区干净，没有未提交的更改')
                      : undefined,
                })}
                {snapshot.untracked.length > 0 &&
                  renderFileSection('untracked', tr('未跟踪文件'), snapshot.untracked, {
                    showCheckbox: false,
                    isStagedGroup: false,
                  })}
              </>
            )}

            {orderedSections(state.sidebarVisibility.sectionOrder ?? SIDEBAR_SECTIONS.slice(), {
            worktrees: state.sidebarVisibility.worktrees && (
            <div key="worktrees" class="wg-section">
              <div class="wg-section-header" onClick={() => toggleSection('worktrees')}>
                <i
                  class={`codicon ${collapsed.worktrees ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
                />
                <span class="wg-section-title">{tr('工作树')}</span>
                <div class="wg-section-meta" onClick={(e) => e.stopPropagation()}>
                  <button
                    class="wg-icon-btn"
                    title={tr('新建工作树')}
                    onClick={() => vscode.postMessage({ type: 'createWorktree' })}
                  >
                    <i class="codicon codicon-add" />
                  </button>
                  <span class="wg-count-badge">{snapshot.worktrees.length}</span>
                </div>
              </div>
              {!collapsed.worktrees &&
                snapshot.worktrees.map((wt) => (
                  <div
                    key={wt.path}
                    class="wg-worktree-row"
                    title={tr('{0}\n分支: {1}', wt.path, wt.branch ?? 'DETACHED')}
                    onClick={() => {
                      if (!wt.isCurrent) {
                        vscode.postMessage({
                          type: 'openWorktree',
                          worktreePath: wt.path,
                          newWindow: false,
                        });
                      }
                    }}
                  >
                    <i class="codicon codicon-folder-library" />
                    <div class="wg-wt-info">
                      <span class="wg-wt-name">{wt.name}</span>
                      {wt.isCurrent && <span class="wg-pill wg-pill-current">{tr('当前')}</span>}
                      {wt.isMerged && <span class="wg-pill wg-pill-merged">{tr('已合并')}</span>}
                      {!wt.isMain && wt.branch && <span class="wg-wt-branch">{wt.branch}</span>}
                    </div>
                    {wt.changeCount > 0 && (
                      <span class="wg-wt-count">{tr('{0} 个改动', wt.changeCount)}</span>
                    )}
                    <div class="wg-wt-actions" onClick={(e) => e.stopPropagation()}>
                      {!wt.isCurrent && (
                        <button
                          class="wg-icon-btn"
                          title={tr('在新窗口打开')}
                          onClick={() =>
                            vscode.postMessage({
                              type: 'openWorktree',
                              worktreePath: wt.path,
                              newWindow: true,
                            })
                          }
                        >
                          <i class="codicon codicon-empty-window" />
                        </button>
                      )}
                      {!wt.isMain && !wt.isCurrent && (
                        <button
                          class="wg-icon-btn"
                          title={tr('移除工作树')}
                          onClick={() =>
                            vscode.postMessage({
                              type: 'removeWorktree',
                              worktreePath: wt.path,
                            })
                          }
                        >
                          <i class="codicon codicon-trash" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
            </div>
            ),

            submodules: state.sidebarVisibility.submodules !== false && snapshot.hasSubmodules && (
              <SubmodulesPane key={`modules-${snapshot.repoId}-${collapsed.submodules}`}
                initiallyOpen={collapsed.submodules === false} repoId={snapshot.repoId} head={snapshot.headOid} busy={state.busy} />
            ),
            shelves: state.sidebarVisibility.shelves !== false && (
              <ShelfPane key={`shelves-${snapshot.repoId}-${collapsed.shelves}`}
                initiallyOpen={collapsed.shelves === false} repoId={snapshot.repoId} busy={state.busy} />
            ),
            stashes: state.sidebarVisibility.stashes && (
            <div key="stashes" class="wg-section">
              <div class="wg-section-header" onClick={() => toggleSection('stashes')}>
                <i
                  class={`codicon ${collapsed.stashes ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
                />
                <span class="wg-section-title">{tr('贮藏')}</span>
                <div class="wg-section-meta" onClick={(e) => e.stopPropagation()}>
                  <button
                    class="wg-icon-btn"
                    title={tr('新建贮藏 (Stash)')}
                    disabled={
                      state.busy ||
                      (snapshot.changes.length === 0 && snapshot.untracked.length === 0)
                    }
                    onClick={() => vscode.postMessage({ type: 'stashCreate' })}
                  >
                    <i class="codicon codicon-add" />
                  </button>
                  <span class="wg-count-badge">{snapshot.stashes.length}</span>
                </div>
              </div>
              {!collapsed.stashes &&
                snapshot.stashes.map((st) => (
                  <div
                    key={st.ref}
                    class="wg-worktree-row"
                    title={tr('{0} · {1}\n点击查看差异', st.ref, st.message)}
                    onClick={() =>
                      vscode.postMessage({ type: 'openCommitDiff', hash: st.hash })
                    }
                  >
                    <i class="codicon codicon-archive" />
                    <div class="wg-wt-info">
                      <span class="wg-wt-name">{st.message}</span>
                    </div>
                    <span class="wg-wt-count">{st.relativeTime}</span>
                    <div class="wg-wt-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        class="wg-icon-btn"
                        title={tr('应用贮藏 (Apply)')}
                        onClick={() => vscode.postMessage({ type: 'stashApply', ref: st.ref })}
                      >
                        <i class="codicon codicon-debug-step-into" />
                      </button>
                      <button
                        class="wg-icon-btn"
                        title={tr('弹出贮藏 (Pop)')}
                        onClick={() => vscode.postMessage({ type: 'stashPop', ref: st.ref })}
                      >
                        <i class="codicon codicon-export" />
                      </button>
                      <button
                        class="wg-icon-btn"
                        title={tr('删除贮藏 (Drop)')}
                        onClick={() => vscode.postMessage({ type: 'stashDrop', ref: st.ref })}
                      >
                        <i class="codicon codicon-trash" />
                      </button>
                    </div>
                  </div>
                ))}
            </div>
            ),

            branches: state.sidebarVisibility.branches && (
            <div key="branches" class="wg-section">
              <div class="wg-section-header" onClick={() => toggleSection('branches')}>
                <i
                  class={`codicon ${collapsed.branches ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
                />
                <span class="wg-section-title">{tr('分支')}</span>
                <div class="wg-section-meta" onClick={(e) => e.stopPropagation()}>
                  <button
                    class="wg-icon-btn"
                    title={tr('筛选分支')}
                    onClick={() => {
                      if (showBranchSearch) {
                        setShowBranchSearch(false);
                        setBranchQuery('');
                      } else {
                        setShowBranchSearch(true);
                        if (collapsed.branches) {
                          setCollapsed((prev) => ({ ...prev, branches: false }));
                        }
                      }
                    }}
                  >
                    <i class="codicon codicon-search" />
                  </button>
                  <button
                    class="wg-icon-btn"
                    title={tr('预览并清理已合并分支')}
                    disabled={state.busy}
                    onClick={() => vscode.postMessage({ type: 'cleanupBranches' })}
                  >
                    <i class="codicon codicon-clear-all" />
                  </button>
                  <button
                    class="wg-icon-btn"
                    title={tr('新建分支')}
                    disabled={state.busy}
                    onClick={() => vscode.postMessage({ type: 'branchCreate' })}
                  >
                    <i class="codicon codicon-add" />
                  </button>
                  <span class="wg-count-badge">{localBranches.length}</span>
                </div>
              </div>
              {!collapsed.branches && (() => {
                const openBranchMenu = (e: MouseEvent, br: GitBranchItem) => {
                  if (br.isRemote) {
                    openMenu(e, [
                      {
                        label: tr('检出为本地跟踪分支'),
                        action: () =>
                          vscode.postMessage({
                            type: 'branchCheckout',
                            name: br.name,
                            isRemote: true,
                          }),
                      },
                      {
                        label: tr('合并到当前分支'),
                        action: () =>
                          vscode.postMessage({ type: 'branchMerge', name: br.name }),
                      },
                      {
                        label: tr('变基到此分支 (Rebase)'),
                        action: () =>
                          vscode.postMessage({ type: 'branchRebase', name: br.name }),
                      },
                      'sep',
                      {
                        label: tr('从此分支新建分支...'),
                        action: () =>
                          vscode.postMessage({ type: 'branchCreate', fromRef: br.name }),
                      },
                      {
                        label: tr('在 Git 日志中查看'),
                        action: () =>
                          vscode.postMessage({ type: 'openGitLog', branchFilter: br.name }),
                      },
                      'sep',
                      {
                        label: tr('复制分支名'),
                        action: () => vscode.postMessage({ type: 'copyText', text: br.name }),
                      },
                    ]);
                    return;
                  }

                  if (br.isCurrent) {
                    openMenu(e, [
                      {
                        label: tr('从此分支新建分支...'),
                        action: () =>
                          vscode.postMessage({ type: 'branchCreate', fromRef: br.name }),
                      },
                      {
                        label: tr('在 Git 日志中查看'),
                        action: () =>
                          vscode.postMessage({ type: 'openGitLog', branchFilter: br.name }),
                      },
                      'sep',
                      {
                        label: tr('重命名分支...'),
                        action: () =>
                          vscode.postMessage({ type: 'branchRename', name: br.name }),
                      },
                      'sep',
                      {
                        label: tr('复制分支名'),
                        action: () => vscode.postMessage({ type: 'copyText', text: br.name }),
                      },
                    ]);
                    return;
                  }

                  openMenu(e, [
                    {
                      label: tr('切换到此分支'),
                      action: () =>
                        vscode.postMessage({ type: 'branchCheckout', name: br.name }),
                    },
                    {
                      label: tr('合并到当前分支'),
                      action: () => vscode.postMessage({ type: 'branchMerge', name: br.name }),
                    },
                    {
                      label: tr('变基到此分支 (Rebase)'),
                      action: () => vscode.postMessage({ type: 'branchRebase', name: br.name }),
                    },
                    'sep',
                    {
                      label: tr('从此分支新建分支...'),
                      action: () =>
                        vscode.postMessage({ type: 'branchCreate', fromRef: br.name }),
                    },
                    {
                      label: tr('在 Git 日志中查看'),
                      action: () =>
                        vscode.postMessage({ type: 'openGitLog', branchFilter: br.name }),
                    },
                    'sep',
                    {
                      label: tr('重命名分支...'),
                      action: () => vscode.postMessage({ type: 'branchRename', name: br.name }),
                    },
                    {
                      label: tr('删除分支'),
                      action: () => vscode.postMessage({ type: 'branchDelete', name: br.name }),
                    },
                    'sep',
                    {
                      label: tr('复制分支名'),
                      action: () => vscode.postMessage({ type: 'copyText', text: br.name }),
                    },
                  ]);
                };

                const renderBranchNodes = (
                  nodes: BranchTreeNode[],
                  prefix: 'local' | 'remote',
                  depth: number,
                ) =>
                  nodes.map((node) => {
                    if (node.branch) {
                      const br = node.branch;
                      return (
                        <div
                          key={`${prefix}:${br.fullName}`}
                          class="wg-branch-row"
                          style={{ paddingLeft: `${12 + depth * 12}px` }}
                          title={`${br.name}${br.upstream ? ` → ${br.upstream}` : ''}${
                            br.isCurrent
                              ? tr('\n当前分支 · 右键查看更多操作')
                              : br.isRemote
                                ? tr('\n双击检出为本地跟踪分支 · 右键查看更多操作')
                                : tr('\n双击切换分支 · 右键查看更多操作')
                          }`}
                          onDblClick={() => {
                            if (!br.isCurrent && !state.busy) {
                              vscode.postMessage({
                                type: 'branchCheckout',
                                name: br.name,
                                isRemote: br.isRemote,
                              });
                            }
                          }}
                          onContextMenu={(e) => openBranchMenu(e, br)}
                        >
                          <i
                            class={`codicon ${
                              br.isCurrent
                                ? 'codicon-check wg-branch-check'
                                : br.isRemote
                                  ? 'codicon-cloud'
                                  : 'codicon-git-branch'
                            }`}
                          />
                          <span class={`wg-branch-row-name ${br.isCurrent ? 'current' : ''}`}>
                            {node.name}
                          </span>
                          {br.isCurrent && <span class="wg-pill wg-pill-current">{tr('当前')}</span>}
                          <span class="wg-branch-counts">
                            {br.ahead > 0 && <span class="wg-ahead">↑{br.ahead}</span>}
                            {br.behind > 0 && <span class="wg-behind">↓{br.behind}</span>}
                          </span>
                          <div
                            class="wg-branch-actions"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {br.isRemote ? (
                              <>
                                <button
                                  class="wg-icon-btn"
                                  title={tr('切换为本地跟踪分支')}
                                  disabled={state.busy}
                                  onClick={() =>
                                    vscode.postMessage({
                                      type: 'branchCheckout',
                                      name: br.name,
                                      isRemote: true,
                                    })
                                  }
                                >
                                  <i class="codicon codicon-arrow-swap" />
                                </button>
                                <button
                                  class="wg-icon-btn"
                                  title={tr('合并到当前分支')}
                                  disabled={state.busy}
                                  onClick={() =>
                                    vscode.postMessage({ type: 'branchMerge', name: br.name })
                                  }
                                >
                                  <i class="codicon codicon-git-merge" />
                                </button>
                              </>
                            ) : br.isCurrent ? (
                              <>
                                <button
                                  class="wg-icon-btn"
                                  title={tr('在 Git 日志中查看')}
                                  onClick={() =>
                                    vscode.postMessage({
                                      type: 'openGitLog',
                                      branchFilter: br.name,
                                    })
                                  }
                                >
                                  <i class="codicon codicon-git-commit" />
                                </button>
                                <button
                                  class="wg-icon-btn"
                                  title={tr('从此分支新建分支')}
                                  disabled={state.busy}
                                  onClick={() =>
                                    vscode.postMessage({
                                      type: 'branchCreate',
                                      fromRef: br.name,
                                    })
                                  }
                                >
                                  <i class="codicon codicon-add" />
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  class="wg-icon-btn"
                                  title={tr('切换分支')}
                                  disabled={state.busy}
                                  onClick={() =>
                                    vscode.postMessage({
                                      type: 'branchCheckout',
                                      name: br.name,
                                    })
                                  }
                                >
                                  <i class="codicon codicon-arrow-swap" />
                                </button>
                                <button
                                  class="wg-icon-btn"
                                  title={tr('合并到当前分支')}
                                  disabled={state.busy}
                                  onClick={() =>
                                    vscode.postMessage({ type: 'branchMerge', name: br.name })
                                  }
                                >
                                  <i class="codicon codicon-git-merge" />
                                </button>
                                <button
                                  class="wg-icon-btn"
                                  title={tr('删除分支')}
                                  disabled={state.busy}
                                  onClick={() =>
                                    vscode.postMessage({ type: 'branchDelete', name: br.name })
                                  }
                                >
                                  <i class="codicon codicon-trash" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    }

                    const dirKey = `${prefix}:dir:${node.fullPath}`;
                    const isClosed = !branchQueryLower && Boolean(collapsedBranchDirs[dirKey]);
                    return (
                      <div key={dirKey}>
                        <div
                          class="wg-tree-dir"
                          style={{ paddingLeft: `${10 + depth * 12}px` }}
                          onClick={() =>
                            setCollapsedBranchDirs((prev) => ({
                              ...prev,
                              [dirKey]: !prev[dirKey],
                            }))
                          }
                        >
                          <i
                            class={`codicon ${isClosed ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
                          />
                          <i class="codicon codicon-folder" />
                          <span>{node.name}</span>
                        </div>
                        {!isClosed && renderBranchNodes(node.children, prefix, depth + 1)}
                      </div>
                    );
                  });

                const showRemote = remoteBranchesOpen || Boolean(branchQueryLower);
                const noMatch =
                  Boolean(branchQueryLower) &&
                  filteredLocalBranches.length === 0 &&
                  filteredRemoteBranches.length === 0;

                return (
                  <>
                    {showBranchSearch && (
                      <div class="wg-branch-search-wrap">
                        <i class="codicon codicon-search" />
                        <input
                          type="text"
                          class="wg-branch-search"
                          placeholder={tr('筛选本地或远程分支...')}
                          value={branchQuery}
                          onInput={(e) =>
                            setBranchQuery((e.currentTarget as HTMLInputElement).value)
                          }
                        />
                        {branchQuery && (
                          <button
                            class="wg-input-clear"
                            title={tr('清除')}
                            onClick={() => setBranchQuery('')}
                          >
                            <i class="codicon codicon-close" />
                          </button>
                        )}
                      </div>
                    )}
                    {renderBranchNodes(localBranchTree, 'local', 0)}
                    {remoteBranches.length > 0 && (
                      <>
                        <div
                          class="wg-branch-sub-header"
                          onClick={() => setRemoteBranchesOpen((v) => !v)}
                        >
                          <i
                            class={`codicon ${showRemote ? 'codicon-chevron-down' : 'codicon-chevron-right'}`}
                          />
                          <span>{tr('远程')}</span>
                          <span class="wg-count-badge">{filteredRemoteBranches.length}</span>
                        </div>
                        {showRemote && renderBranchNodes(remoteBranchTree, 'remote', 1)}
                      </>
                    )}
                    {noMatch && <div class="wg-branch-empty">{tr('未找到匹配的分支')}</div>}
                  </>
                );
              })()}
            </div>
            ),
            })}
          </div>

          {state.sidebarVisibility.timeline && (
          <TimelinePane
            timeline={state.timeline}
            headOid={snapshot.headOid}
            busy={state.busy}
            collapsed={timelineCollapsed}
            dragging={resizingTimeline}
            onToggleCollapsed={toggleTimelineCollapsed}
            onResizeStart={startTimelineResize}
            onResizeReset={resetTimelineSplit}
            postMessage={(msg) => vscode.postMessage(msg)}
            onOpenMenu={openMenu}
          />
          )}
          </div>

          <div class="wg-commit-dock">
            <div class="wg-amend-row">
              <label class="wg-amend-label">
                <input
                  type="checkbox"
                  class="wg-checkbox"
                  checked={state.amend}
                  disabled={state.busy || !snapshot.headOid}
                  onChange={(e) => {
                    flushDraft();
                    vscode.postMessage({
                      type: 'setAmend', repoId: snapshot.repoId, listId: state.activeListId,
                      amend: (e.currentTarget as HTMLInputElement).checked,
                    });
                  }}
                />
                <span>{tr('修改上次提交')}</span>
              </label>
              {state.commitTemplate && (
                <button class="wg-icon-btn" title={tr('在光标处插入提交模板')} disabled={state.busy}
                  onClick={() => {
                    const input = draftInput.current!;
                    input.setRangeText(state.commitTemplate, input.selectionStart, input.selectionStart, 'end');
                    handleDraftChange(input.value);
                    input.focus();
                  }}>
                  <i class="codicon codicon-insert" />
                </button>
              )}
              {state.wrapColumn > 0 && (
                <button class="wg-icon-btn" title={tr('提交时正文按 {0} 列换行，点击预览到草稿', state.wrapColumn)}
                  onClick={() => handleDraftChange(wrapCommitMessage(draft, state.wrapColumn))}>
                  <i class="codicon codicon-word-wrap" />
                </button>
              )}
              {activeList && (
                <span class="wg-current-list" title={tr('当前提交范围：{0}', activeList.name)}>
                  {activeList.name}
                </span>
              )}
              <button
                class="wg-mode-toggle"
                title={tr('点击切换提交模式（勾选模式 / 暂存区模式）')}
                onClick={toggleCommitMode}
              >
                {state.commitMode === 'changelist' ? tr('勾选模式') : tr('暂存区模式')}
              </button>
            </div>

            <textarea
              ref={draftInput}
              class="wg-commit-input"
              placeholder={activeList ? tr('{0} · 提交信息 (Ctrl+Enter)', activeList.name) : tr('提交信息 (Ctrl+Enter 提交)')}
              value={draft}
              onInput={(e) => handleDraftChange((e.currentTarget as HTMLTextAreaElement).value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  triggerCommit(false);
                }
              }}
            />

            <div class="wg-commit-btns">
              <button
                class="wg-btn-primary"
                disabled={!canCommit}
                title={blockedReason || (state.amend
                  ? tr('修改上次提交{0}', commitCount > 0 ? tr(' ({0} 个文件)', commitCount) : '')
                  : tr('提交 {0} 个文件', commitCount))}
                onClick={() => triggerCommit(false)}
              >
                {state.amend
                  ? tr('修改提交{0}', commitCount > 0 ? ` (${commitCount})` : '')
                  : commitCount > 0
                    ? tr('提交 ({0})', commitCount)
                    : tr('提交')}
              </button>
              <button
                class="wg-btn-secondary"
                disabled={!canCommit}
                title={blockedReason || tr('提交并推送到远程')}
                onClick={() => triggerCommit(true)}
              >
                {tr('提交并推送')}
              </button>
            </div>

            {snapshot.lastCommit && (
              <div class="wg-last-commit">
                <div
                  class="wg-last-commit-main"
                  title={`${snapshot.lastCommit.shortHash} · ${snapshot.lastCommit.subject} (${snapshot.lastCommit.author})`}
                  onClick={() =>
                    vscode.postMessage({
                      type: 'openCommitDiff',
                      hash: snapshot.lastCommit!.hash,
                    })
                  }
                >
                  <span class="wg-last-commit-subject">{snapshot.lastCommit.subject}</span>
                  <span class="wg-last-commit-time">{snapshot.lastCommit.relativeTime}</span>
                </div>
                <button
                  class="wg-undo-btn"
                  disabled={state.busy}
                  title={tr('软撤销上次提交 (git reset --soft HEAD~1)，改动保留在工作区')}
                  onClick={() => vscode.postMessage({ type: 'undoLastCommit' })}
                >
                  {tr('撤销')}
                </button>
                <button
                  class="wg-icon-btn"
                  title={tr('更多')}
                  onClick={(e) =>
                    openMenu(e, [
                      {
                        label: tr('查看此次提交差异'),
                        action: () =>
                          vscode.postMessage({
                            type: 'openCommitDiff',
                            hash: snapshot.lastCommit!.hash,
                          }),
                      },
                      {
                        label: tr('复制提交号 ({0})', snapshot.lastCommit!.shortHash),
                        action: () =>
                          vscode.postMessage({
                            type: 'copyText',
                            text: snapshot.lastCommit!.hash,
                          }),
                      },
                    ])
                  }
                >
                  <i class="codicon codicon-ellipsis" />
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {menu && (
        <div
          class="wg-menu-popover"
          style={{ left: `${menu.x}px`, top: `${menu.y}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          {menu.items.map((item, idx) =>
            item === 'sep' ? (
              <div key={`sep-${idx}`} class="wg-menu-sep" />
            ) : (
              <button
                key={item.label}
                class="wg-menu-item"
                onClick={() => {
                  setMenu(null);
                  item.action();
                }}
              >
                <span>{item.label}</span>
              </button>
            ),
          )}
        </div>
      )}

      {toast && <div class={`wg-toast ${toast.level}`}>{toast.text}</div>}
    </div>
    </ReferenceProvider>
  );
}
