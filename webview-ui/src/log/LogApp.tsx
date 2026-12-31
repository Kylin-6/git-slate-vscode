import { tr } from '../../../src/shared/i18n';
import { branchHistory, foldHistory } from '../../../src/shared/graph';
import { RebaseEditor } from './RebaseEditor';
import type { RebasePlan } from '../../../src/shared/rebase';
import { ReferenceProvider, References } from '../common/References';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  BatchAction,
  CommitDetail,
  DateFilterPreset,
  ExtToLogWebviewMessage,
  GitLogCommitRow,
  GitLogFilter,
  GitLogPanelState,
  LogWebviewMessage,
  RangeCompareDetail,
} from '../../../src/shared/protocol';
import { getVsCodeApi } from '../common/vscodeApi';
import { applyBranchColorTheme } from '../common/branchTheme';
import { DropdownSelect, type DropdownOption } from '../common/DropdownSelect';
import { BranchSidebar } from './BranchSidebar';
import { CommitDetailPane, mergeRefBadges } from './CommitDetailPane';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings';
import { DagCell } from './DagCell';

const vscode = getVsCodeApi<LogWebviewMessage>();

function avatarInitial(name: string): string {
  const t = name.trim();
  return t ? t[0].toUpperCase() : '?';
}

function avatarHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) % 360;
  }
  return h;
}

interface ContextMenuState {
  x: number;
  y: number;
  items: Array<{ label: string; action: () => void } | 'sep'>;
}

export function LogApp() {
  const [state, setState] = useState<GitLogPanelState | null>(null);
  const rowHeight = state?.rowHeight ?? DEFAULT_SETTINGS['log.rowHeight'];
  const columns = state?.columns ?? DEFAULT_SETTINGS['log.columns'];
  const [searchText, setSearchText] = useState('');
  const [pathText, setPathText] = useState('');

  const [batch, setBatch] = useState<string[]>([]);
  const batchSet = useMemo(() => new Set(batch), [batch]);
  const [selectedUncommitted, setSelectedUncommitted] = useState(false);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [compareHash, setCompareHash] = useState<string | null>(null);
  const [trace, setTrace] = useState<{ hash: string; name: string } | null>(null);
  const [fold, setFold] = useState(false);
  const [expanded, setExpanded] = useState(new Set<string>());
  const [flashHash, setFlashHash] = useState<string | null>(null);

  const [commitDetail, setCommitDetail] = useState<CommitDetail | null>(null);
  const [rangeDetail, setRangeDetail] = useState<RangeCompareDetail | null>(null);
  const [filesFocused, setFilesFocused] = useState(false);

  // Resizable 3-column widths
  const [pane, setPane] = useState<'branches' | 'commits' | 'detail'>('commits');
  const [leftWidth, setLeftWidth] = useState(195);
  const [rightWidth, setRightWidth] = useState(360);
  const [dragging, setDragging] = useState<'left' | 'right' | null>(null);

  // Virtual list scroll metrics
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  const [plan, setPlan] = useState<RebasePlan | null>(null);
  const [rebaseBusy, setRebaseBusy] = useState(false);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [toast, setToast] = useState<{ level: 'info' | 'error'; text: string } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const filterTimer = useRef<number | null>(null);
  const cancelFilter = () => {
    if (filterTimer.current !== null) window.clearTimeout(filterTimer.current);
    filterTimer.current = null;
  };

  useLayoutEffect(() => {
    let repoId: string | null = null;
    let defaultFold: boolean | undefined;
    const onMsg = (ev: MessageEvent<ExtToLogWebviewMessage>) => {
      const msg = ev.data;
      if (msg.type === 'state') {
        setState(msg.state);
        if (repoId !== msg.state.activeRepoId || defaultFold !== msg.state.foldLinearHistory) {
          defaultFold = msg.state.foldLinearHistory;
          setFold(!!defaultFold);
          setExpanded(new Set());
        }
        if (repoId !== msg.state.activeRepoId) {
          repoId = msg.state.activeRepoId;
          cancelFilter();
          setSelectedHash(null);
          setBatch([]);
          setTrace(null);
          setMenu(null);
          setCompareHash(null);
          setSelectedUncommitted(false);
          setCommitDetail(null);
          setRangeDetail(null);
          setPane('commits');
        }
        if (filterTimer.current === null) {
          setSearchText(msg.state.filter.search);
          setPathText(msg.state.filter.path);
        }
        vscode.setState({
          repoId: msg.state.activeRepoId,
          filter: msg.state.filter,
        });
      } else if (msg.type === 'rebasePlan') {
        setPlan(msg.plan);
      } else if (msg.type === 'rebaseBusy') {
        setRebaseBusy(msg.busy);
      } else if (msg.type === 'totalCount') {
        setState((prev) => prev && { ...prev, totalCount: msg.count });
      } else if (msg.type === 'commitDetail') {
        setCommitDetail(msg.detail);
      } else if (msg.type === 'rangeDetail') {
        setRangeDetail(msg.detail);
      } else if (msg.type === 'focusCommit') {
        setBatch([]);
        setFold(false);
        setPane('commits');
        setSelectedUncommitted(false);
        setCompareHash(null);
        setRangeDetail(null);
        setSelectedHash(msg.hash);
        setFlashHash(msg.hash);
        setTimeout(() => setFlashHash(null), 1500);
      } else if (msg.type === 'toast') {
        setToast({ level: msg.level, text: msg.text });
        if (toastTimer.current) window.clearTimeout(toastTimer.current);
        toastTimer.current = window.setTimeout(() => setToast(null), 3200);
      }
    };
    window.addEventListener('message', onMsg);
    vscode.postMessage({ type: 'ready' });
    return () => {
      cancelFilter();
      window.removeEventListener('message', onMsg);
    };
  }, []);

  useEffect(() => setPlan(null), [state?.activeRepoId]);

  useEffect(() => {
    if (!batch.length || !state || state.loading) return;
    const loaded = new Set(state.commits.map((row) => row.hash));
    if (batch.some((hash) => !loaded.has(hash))) {
      setBatch([]);
      setCompareHash(null);
    }
  }, [state?.commits, state?.loading, batch]);

  useEffect(() => {
    if (trace && state && !state.loading && !state.commits.some((row) =>
      row.hash === trace.hash && row.refs.some((r) => r.name === trace.name))) setTrace(null);
  }, [state?.commits, state?.loading, trace]);

  // A status update must not reselect the first commit or fetch its details again.
  useEffect(() => {
    if (!state || state.loading) return;
    if (selectedUncommitted && state.uncommittedCount > 0) return;
    if (selectedUncommitted) setSelectedUncommitted(false);
    if (compareHash && !state.commits.some((commit) => commit.hash === compareHash)) {
      setCompareHash(null);
    }
    if (selectedHash && state.commits.some((commit) => commit.hash === selectedHash)) return;
    setCompareHash(null);
    const hash = state.commits[0]?.hash ?? null;
    setSelectedHash(hash);
    if (!hash) return;
    vscode.postMessage({ type: 'selectCommit', hash });
  }, [state?.commits, state?.loading, state?.uncommittedCount, selectedUncommitted, selectedHash, compareHash]);

  const { commits, counts } = useMemo(() => {
    const rows = state?.commits ?? [];
    return fold ? foldHistory(rows, expanded, selectedHash) : { commits: rows, counts: new Map<string, number>() };
  }, [state?.commits, fold, expanded, selectedHash]);
  const traced = useMemo(() => trace && branchHistory(state?.commits ?? [], trace.hash),
    [state?.commits, trace]);

  // Scroll to focused commit when state commits list updates
  useEffect(() => {
    if (!flashHash || !state || !viewportRef.current) return;
    const idx = commits.findIndex((c) => c.hash === flashHash);
    if (idx !== -1) {
      const targetTop = Math.max(0, idx * rowHeight - viewportHeight / 3);
      viewportRef.current.scrollTop = targetTop;
      setScrollTop(targetTop);
    }
  }, [flashHash, commits.length, rowHeight]);

  // Measure virtual list viewport height
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => setViewportHeight(el.clientHeight || 600);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [Boolean(state)]);

  // Drag resizers
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: MouseEvent) => {
      if (dragging === 'left') {
        setLeftWidth(Math.max(140, Math.min(340, e.clientX)));
      } else {
        setRightWidth(Math.max(260, Math.min(580, window.innerWidth - e.clientX)));
      }
    };
    const onUp = () => setDragging(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging]);

  useEffect(() => {
    applyBranchColorTheme(state?.branchColorTheme);
  }, [state?.branchColorTheme]);

  // Dismiss context menu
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

  // Global keyboard shortcuts (Tab / ArrowUp / ArrowDown / Enter)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (inInput || target?.closest('dialog, .wg-dd-menu')) return;
      if (e.key === 'Enter' && target?.closest('button')) return;

      if (e.key === 'Escape') {
        setTrace(null);
        setMenu(null);
        setBatch([]);
        setCompareHash(null);
        return;
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        setFilesFocused((prev) => !prev);
        if (window.innerWidth < 620) setPane((prev) => prev === 'detail' ? 'commits' : 'detail');
        return;
      }

      if (e.key === 'Enter' && selectedUncommitted) {
        vscode.postMessage({ type: 'openWorkingDiff' });
        return;
      }
      if (!state || state.commits.length === 0) return;

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setFilesFocused(false);
        setPane('commits');
        const currIdx = selectedHash
          ? commits.findIndex((c) => c.hash === selectedHash)
          : -1;
        const nextIdx =
          e.key === 'ArrowDown'
            ? Math.min(commits.length - 1, currIdx + 1)
            : Math.max(0, currIdx - 1);
        const nextCommit = commits[nextIdx];
        if (nextCommit) {
          if (counts.has(nextCommit.hash)) setExpanded((prev) => new Set(prev).add(nextCommit.hash));
          setSelectedUncommitted(false);
          setCompareHash(null);
          setRangeDetail(null);
          setBatch([]);
          setSelectedHash(nextCommit.hash);
          vscode.postMessage({ type: 'selectCommit', hash: nextCommit.hash });

          if (viewportRef.current) {
            const top = nextIdx * rowHeight;
            const bottom = top + rowHeight;
            if (top < viewportRef.current.scrollTop) {
              viewportRef.current.scrollTop = top;
            } else if (bottom > viewportRef.current.scrollTop + viewportHeight) {
              viewportRef.current.scrollTop = bottom - viewportHeight;
            }
          }
        }
      } else if (e.key === 'Enter' && selectedHash) {
        if (compareHash) {
          vscode.postMessage({ type: 'openRangeDiff', fromHash: compareHash, toHash: selectedHash });
        } else {
          vscode.postMessage({ type: 'openCommitDiff', hash: selectedHash });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state, selectedHash, selectedUncommitted, compareHash, viewportHeight, commits, counts]);

  const selectedRow = useMemo(
    () => state?.commits.find((row) => row.hash === selectedHash),
    [state?.commits, selectedHash],
  );

  const previousHeight = useRef(rowHeight);
  useLayoutEffect(() => {
    const view = viewportRef.current;
    if (view && previousHeight.current !== rowHeight) {
      view.scrollTop = Math.round(scrollTop * rowHeight / previousHeight.current);
      setScrollTop(view.scrollTop);
    }
    previousHeight.current = rowHeight;
  }, [rowHeight]);

  // Virtual window calculation
  const totalHeight = commits.length * rowHeight + (state?.hasMore ? 36 : 0);
  const overscan = 12;
  // Folding or filtering can shrink the list before the browser sends a scroll event.
  const top = Math.min(scrollTop, Math.max(0, totalHeight - viewportHeight));
  useLayoutEffect(() => {
    if (scrollTop !== top) setScrollTop(top);
  }, [scrollTop, top]);
  const startIndex = Math.max(0, Math.floor(top / rowHeight) - overscan);
  const endIndex = Math.min(
    commits.length,
    Math.ceil((top + viewportHeight) / rowHeight) + overscan,
  );
  const visibleCommits = commits.slice(startIndex, endIndex);

  // Dynamic compact DAG width based on visible viewport rows (no huge blank gutter!)
  const visibleMaxLanes = useMemo(() => {
    let m = 1;
    for (let i = 0; i < visibleCommits.length; i++) {
      if (visibleCommits[i].dag.maxLanes > m) m = visibleCommits[i].dag.maxLanes;
    }
    return m;
  }, [visibleCommits]);

  const updateFilter = (patch: Partial<GitLogFilter>, debounce = false) => {
    if (!state) return;
    cancelFilter();
    const filter = { ...state.filter, search: searchText, path: pathText, ...patch };
    const send = () => {
      filterTimer.current = null;
      vscode.postMessage({ type: 'setFilter', filter });
    };
    if (debounce) filterTimer.current = window.setTimeout(send, 240);
    else send();
  };

  const jumpToCommit = (hash: string) => {
    setBatch([]);
    setFold(false);
    setSelectedUncommitted(false);
    setCompareHash(null);
    setRangeDetail(null);
    setPane('commits');
    setSelectedHash(hash);
    setFlashHash(hash);
    setTimeout(() => setFlashHash(null), 1500);
    vscode.postMessage({ type: 'selectCommit', hash });
  };

  const selectCommitRow = (commit: GitLogCommitRow, e: MouseEvent) => {
    setSelectedUncommitted(false);
    setFilesFocused(false);
    setPane('commits');
    let hashes = [commit.hash];
    if (selectedHash && !selectedUncommitted) {
      if (e.shiftKey) {
        const rows = state?.commits ?? commits;
        const start = rows.findIndex((c) => c.hash === selectedHash);
        const end = rows.indexOf(commit);
        if (start >= 0 && end >= 0) {
          const range = rows.slice(Math.min(start, end), Math.max(start, end) + 1);
          if (range.some((c) => counts.has(c.hash))) setFold(false);
          hashes = [selectedHash, ...range.map((c) => c.hash).filter((h) => h !== selectedHash)];
        }
      } else if (e.ctrlKey || e.metaKey) {
        const previous = batch.length ? batch : [selectedHash];
        hashes = previous.includes(commit.hash)
          ? previous.filter((h) => h !== commit.hash) : [...previous, commit.hash];
      }
    }
    const primary = hashes[0] ?? commit.hash;
    setBatch(hashes.length > 1 ? hashes : []);
    setRangeDetail(null);
    setSelectedHash(primary);
    if (hashes.length === 2) {
      setCompareHash(hashes[1]);
      vscode.postMessage({ type: 'compareCommits', hashA: hashes[1], hashB: primary });
    } else {
      setCompareHash(null);
      if (hashes.length <= 1 || primary !== selectedHash || commitDetail?.hash !== primary) {
        vscode.postMessage({ type: 'selectCommit', hash: primary });
      }
    }
  };

  const openBatchMenu = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!state?.activeRepoId || batch.length < 2) return;
    const repoId = state.activeRepoId;
    const item = (label: string, action: BatchAction) => ({
      label, action: () => vscode.postMessage({ type: 'batch', repoId, hashes: batch, action }),
    });
    const items: ContextMenuState['items'] = [
      item(tr('查看累计变更'), 'diff'), item(tr('导出所选补丁…'), 'export'), 'sep',
      item(tr('复制全部提交号'), 'hashes'), item(tr('复制完整提交说明'), 'messages'), 'sep',
      item(tr('批量 Cherry-pick…'), 'cherry-pick'), item(tr('批量 Revert…'), 'revert'),
      item(tr('合并为一个提交…'), 'squash'),
    ];
    setMenu({
      items, x: Math.max(4, Math.min(e.clientX, window.innerWidth - 200)),
      y: Math.max(4, Math.min(e.clientY, window.innerHeight - 238)),
    });
  };

  const openCommitContextMenu = (commit: GitLogCommitRow, e: MouseEvent) => {
    if (!state?.activeRepoId) return;
    const repoId = state.activeRepoId;
    if (batchSet.has(commit.hash)) return openBatchMenu(e);
    e.preventDefault();
    e.stopPropagation();
    const items: ContextMenuState['items'] = [
      {
        label: `Checkout (${commit.shortHash})`,
        action: () => vscode.postMessage({ type: 'checkout', ref: commit.hash }),
      },
      {
        label: tr('从此提交新建分支...'),
        action: () => vscode.postMessage({ type: 'createBranch', hash: commit.hash }),
      },
      'sep',
      {
        label: tr('从此提交开始交互式变基…'),
        action: () => vscode.postMessage({ type: 'prepareRebase', repoId, hash: commit.hash }),
      },
      {
        label: tr('修正此提交 (Fixup / Squash)…'),
        action: () => vscode.postMessage({ type: 'createFixup', repoId, hash: commit.hash }),
      },
      {
        label: tr('修改提交说明 (Reword)…'),
        action: () => vscode.postMessage({ type: 'prepareRebase', repoId, hash: commit.hash, reword: true }),
      },
      'sep',
      {
        label: tr('Cherry-pick 此提交'),
        action: () => vscode.postMessage({ type: 'cherryPick', hash: commit.hash }),
      },
      {
        label: tr('Revert 此提交'),
        action: () => vscode.postMessage({ type: 'revert', hash: commit.hash }),
      },
      'sep',
      {
        label: tr('Reset 到此提交 (Soft)'),
        action: () => vscode.postMessage({ type: 'reset', hash: commit.hash, mode: 'soft' }),
      },
      {
        label: tr('Reset 到此提交 (Mixed)'),
        action: () => vscode.postMessage({ type: 'reset', hash: commit.hash, mode: 'mixed' }),
      },
      {
        label: tr('Reset 到此提交 (Hard)'),
        action: () => vscode.postMessage({ type: 'reset', hash: commit.hash, mode: 'hard' }),
      },
      'sep',
      {
        label: tr('创建标签 (Tag)...'),
        action: () => vscode.postMessage({ type: 'createTag', hash: commit.hash }),
      },
      {
        label: tr('导出此提交补丁…'),
        action: () => vscode.postMessage({ type: 'exportCommit', repoId, hash: commit.hash }),
      },
      {
        label: tr('与当前工作区对比'),
        action: () => vscode.postMessage({ type: 'openRangeDiff', fromHash: commit.hash }),
      },
      'sep',
      {
        label: tr('复制提交号 ({0})', commit.shortHash),
        action: () => vscode.postMessage({ type: 'copyText', text: commit.hash }),
      },
      {
        label: tr('复制提交说明'),
        action: () => vscode.postMessage({ type: 'copyText', text: commit.subject }),
      },
    ];
    const x = Math.min(e.clientX, window.innerWidth - 200);
    const y = Math.min(e.clientY, window.innerHeight - items.length * 25 - 16);
    setMenu({ x: Math.max(4, x), y: Math.max(4, y), items });
  };

  const repoOptions: DropdownOption[] = useMemo(
    () =>
      (state?.repos ?? []).map((r) => ({
        value: r.id,
        label: r.name,
        icon: 'codicon-repo',
      })),
    [state?.repos],
  );

  const branchOptions: DropdownOption[] = useMemo(() => {
    const opts: DropdownOption[] = [{ value: '', label: tr('全部') }];
    if (!state) return opts;
    for (const b of state.refs.localBranches) {
      opts.push({
        value: b.name,
        label: b.name,
        group: tr('本地分支'),
        icon: 'codicon-git-branch',
        description: b.isCurrent ? tr('当前') : undefined,
      });
    }
    for (const b of state.refs.remoteBranches) {
      opts.push({
        value: b.name,
        label: b.name,
        group: tr('远程分支'),
        icon: 'codicon-cloud',
      });
    }
    return opts;
  }, [state?.refs.localBranches, state?.refs.remoteBranches]);

  const authorOptions: DropdownOption[] = useMemo(() => {
    const opts: DropdownOption[] = [{ value: '', label: tr('全部') }];
    if (!state) return opts;
    for (const a of state.refs.authors) {
      opts.push({ value: a, label: a, icon: 'codicon-account' });
    }
    return opts;
  }, [state?.refs.authors]);

  const dateOptions: DropdownOption[] = useMemo(
    () => [
      { value: 'all', label: tr('全部') },
      { value: 'today', label: tr('今天') },
      { value: '7d', label: tr('7 天内') },
      { value: '30d', label: tr('30 天内') },
      { value: '1y', label: tr('一年内') },
    ],
    [],
  );

  const hasActiveFilter = Boolean(
    state &&
      (state.filter.search ||
        state.filter.branch ||
        state.filter.author ||
        state.filter.date !== 'all' ||
        state.filter.path || state.filter.excludedRefs?.length),
  );

  const clearAllFilters = () => {
    setSearchText('');
    setPathText('');
    updateFilter({ search: '', branch: '', author: '', date: 'all', path: '', excludedRefs: [] });
  };

  if (!state) {
    return <div class="wg-empty">{tr('正在加载 Git 日志...')}</div>;
  }

  const onViewportScroll = () => {
    const el = viewportRef.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
    const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (remaining < 240 && state.hasMore && !state.loadingMore && !state.loading) {
      vscode.postMessage({ type: 'loadMore' });
    }
  };

  const countLabel =
    state.totalCount !== null
      ? tr('{0} 个提交', state.totalCount)
      : tr('{0}{1} 个提交', state.commits.length, state.hasMore ? '+' : '');

  const detailMode = selectedUncommitted
    ? 'uncommitted'
    : compareHash && selectedHash
      ? 'range'
      : selectedHash
        ? 'commit'
        : 'empty';

  return (
    <ReferenceProvider values={state.autolinks}>
    <div class="wg-log-root">
      <div class="wg-log-toolbar">
        {state.repos.length > 1 && (
          <DropdownSelect
            value={state.activeRepoId ?? ''}
            options={repoOptions}
            triggerIcon="codicon-repo"
            searchable={state.repos.length > 6}
            searchPlaceholder={tr('筛选仓库...')}
            title={tr('切换 Git 仓库')}
            minMenuWidth={180}
            onChange={(repoId) => {
              cancelFilter();
              vscode.postMessage({ type: 'selectRepo', repoId });
            }}
          />
        )}

        <div class="wg-log-search-box">
          <i class="codicon codicon-search" />
          <input
            type="text"
            placeholder={tr('按说明或提交号筛选')}
            value={searchText}
            onInput={(e) => {
              setSearchText(e.currentTarget.value);
              updateFilter({ search: e.currentTarget.value }, true);
            }}
          />
          {searchText && (
            <button
              class="wg-input-clear"
              title={tr('清除搜索')}
              onClick={() => {
                setSearchText('');
                updateFilter({ search: '' });
              }}
            >
              <i class="codicon codicon-close" />
            </button>
          )}
        </div>

        <div class="wg-filter-chips">
          <DropdownSelect
            prefix={tr('分支')}
            value={state.filter.branch}
            options={branchOptions}
            active={Boolean(state.filter.branch)}
            searchPlaceholder={tr('搜索本地或远程分支...')}
            title={tr('按分支筛选')}
            minMenuWidth={240}
            onChange={(branch) => updateFilter({ branch })}
          />

          <DropdownSelect
            prefix={tr('作者')}
            value={state.filter.author}
            options={authorOptions}
            active={Boolean(state.filter.author)}
            searchPlaceholder={tr('搜索作者...')}
            title={tr('按作者筛选')}
            minMenuWidth={200}
            onChange={(author) => updateFilter({ author })}
          />

          <DropdownSelect
            prefix={tr('日期')}
            value={state.filter.date}
            options={dateOptions}
            active={state.filter.date !== 'all'}
            searchable={false}
            title={tr('按日期范围筛选')}
            minMenuWidth={140}
            onChange={(date) => updateFilter({ date: date as DateFilterPreset })}
          />

          <div class={`wg-path-chip ${pathText ? 'active' : ''}`} title={tr('按文件或目录路径筛选')}>
            <i class="codicon codicon-file-directory" />
            <input
              type="text"
              placeholder={tr('路径')}
              value={pathText}
              onInput={(e) => {
                setPathText(e.currentTarget.value);
                updateFilter({ path: e.currentTarget.value }, true);
              }}
            />
            {pathText && (
              <button
                class="wg-input-clear"
                title={tr('清除路径')}
                onClick={() => {
                  setPathText('');
                  updateFilter({ path: '' });
                }}
              >
                <i class="codicon codicon-close" />
              </button>
            )}
          </div>

          {hasActiveFilter && (
            <button
              class="wg-clear-filters-btn"
              title={tr('重置所有筛选条件')}
              onClick={clearAllFilters}
            >
              <i class="codicon codicon-clear-all" />
              <span>{tr('重置')}</span>
            </button>
          )}
        </div>

        <div class="wg-log-views" role="group" aria-label={tr('日志视图')}>
          <button aria-pressed={pane === 'branches'} onClick={() => setPane('branches')}>{tr('分支')}</button>
          <button aria-pressed={pane === 'commits'} onClick={() => setPane('commits')}>{tr('提交')}</button>
          <button aria-pressed={pane === 'detail'} onClick={() => setPane('detail')}>{tr('详情')}</button>
        </div>
        <div class="wg-log-toolbar-right">
          <span class="wg-commit-count">{countLabel}</span>
          <button
            class="wg-icon-btn"
            title={tr('提交图选项')}
            aria-pressed={fold || !!state.filter.excludedRefs?.length}
            onClick={(e) => {
              e.stopPropagation();
              setMenu({
                x: Math.max(4, e.clientX - 180), y: e.clientY + 8,
                items: [
                  { label: fold ? tr('展开全部提交') : tr('折叠连续的直线历史'), action: () => {
                    setFold(!fold);
                    setBatch([]);
                    setCompareHash(null);
                    setExpanded(new Set());
                  } },
                  { label: tr('排除分支…'), action: () => vscode.postMessage({ type: 'pickExcludedBranches' }) },
                  'sep',
                  { label: tr('从历史恢复点创建分支…'), action: () => {
                    if (state.activeRepoId) vscode.postMessage({ type: 'recoverHistory', repoId: state.activeRepoId });
                  } },
                ],
              });
            }}
          ><i class="codicon codicon-git-branch" /></button>
          <button
            class="wg-icon-btn"
            title={tr('刷新日志')}
            disabled={state.loading}
            onClick={() => vscode.postMessage({ type: 'refresh' })}
          >
            <i class="codicon codicon-refresh" />
          </button>
        </div>
      </div>

      {(state.loading || rebaseBusy) && <div class="wg-busy-bar" />}

      {/* Main 3-column layout */}
      <div class="wg-log-panes" data-pane={pane}>
        <div class="wg-branches-pane" style={{ width: leftWidth }}>
          <BranchSidebar
            refs={state.refs}
            activeBranchFilter={state.filter.branch}
            onSelectBranch={(br) => updateFilter({ branch: br })}
            onCheckoutBranch={(br) => vscode.postMessage({ type: 'checkout', ref: br })}
            onJumpCommit={jumpToCommit}
            onStashContextMenu={(ref, e) => {
              e.preventDefault();
              e.stopPropagation();
              const items: ContextMenuState['items'] = [
                {
                  label: tr('应用贮藏 ({0})', ref),
                  action: () => vscode.postMessage({ type: 'stashApply', ref }),
                },
                {
                  label: tr('弹出贮藏 ({0})', ref),
                  action: () => vscode.postMessage({ type: 'stashPop', ref }),
                },
                'sep',
                {
                  label: tr('删除贮藏 ({0})', ref),
                  action: () => vscode.postMessage({ type: 'stashDrop', ref }),
                },
              ];
              setMenu({
                x: Math.max(4, Math.min(e.clientX, window.innerWidth - 180)),
                y: Math.max(4, Math.min(e.clientY, window.innerHeight - 120)),
                items,
              });
            }}
          />
        </div>

        <div
          class={`wg-resizer ${dragging === 'left' ? 'dragging' : ''}`}
          onMouseDown={() => setDragging('left')}
        />

        {/* Center column: Uncommitted row + Virtualized DAG */}
        <div class="wg-log-center">
          {(trace || (!!state.filter.excludedRefs?.length && !state.filter.branch)) && (
            <div class="wg-graph-filters">
              {trace && <button title={tr('清除高亮')} onClick={() => setTrace(null)}>
                {tr('高亮 {0} ×', trace.name)}
              </button>}
              {!!state.filter.excludedRefs?.length && !state.filter.branch &&
                <button title={state.filter.excludedRefs.join('\n')} onClick={() => updateFilter({ excludedRefs: [] })}>
                  {tr('已排除 {0} 个分支 ×', state.filter.excludedRefs.length)}
                </button>}
            </div>
          )}
          {batch.length > 1 && (
            <div class="wg-graph-filters wg-batch-toolbar">
              <button disabled={rebaseBusy} onClick={openBatchMenu}>
                {tr('已选 {0} 条 · 批量操作 ', batch.length)}<i class="codicon codicon-chevron-down" />
              </button>
              <button title={tr('取消多选 (Esc)')} onClick={() => { setBatch([]); setCompareHash(null); }}>
                <i class="codicon codicon-close" />
              </button>
            </div>
          )}
          {state.uncommittedCount > 0 && (
            <div
              class={`wg-uncommitted-row ${selectedUncommitted ? 'selected' : ''}`}
              onClick={() => {
                setSelectedUncommitted(true);
                setBatch([]);
                setCompareHash(null);
              }}
              onDblClick={() => vscode.postMessage({ type: 'openWorkingDiff' })}
            >
              <span class="wg-uncommitted-dot" />
              <span style={{ fontWeight: 600 }}>{tr('未提交的更改')}</span>
              <span class="wg-uncommitted-count">{tr('{0} 个文件', state.uncommittedCount)}</span>
            </div>
          )}

          <div
            ref={viewportRef}
            class="wg-vlist-viewport"
            tabIndex={0}
            onScroll={onViewportScroll}
          >
            {commits.length === 0 && !state.loading ? (
              <div class="wg-empty">{tr('没有符合当前筛选条件的提交')}</div>
            ) : (
              <div class="wg-vlist-spacer" style={{ height: `${totalHeight}px`, '--wg-row-h': `${rowHeight}px` }}>
                {visibleCommits.map((commit, offset) => {
                  const rowIndex = startIndex + offset;
                  const isSelected = !selectedUncommitted && (selectedHash === commit.hash ||
                    (batch.length > 2 && batchSet.has(commit.hash)));
                  const isCompareSecondary = !selectedUncommitted && compareHash === commit.hash;
                  const isFlashing = flashHash === commit.hash;

                  const folded = counts.get(commit.hash);
                  if (folded) return (
                    <button
                      class="wg-commit-row wg-folded"
                      style={{ transform: `translateY(${rowIndex * rowHeight}px)` }}
                      key={commit.hash}
                      onClick={() => setExpanded((prev) => new Set(prev).add(commit.hash))}
                    >
                      <DagCell rowHeight={rowHeight} dag={commit.dag} widthLanes={visibleMaxLanes} isMerge={false} isSelected={false} />
                      <i class="codicon codicon-unfold" />{tr(' 展开 {0} 个提交', folded)}
                    </button>
                  );
                  const mergedRefs = columns.includes('refs') ? mergeRefBadges(commit.refs) : [];
                  const shownRefs = mergedRefs.slice(0, 2);
                  const hiddenCount = mergedRefs.length - shownRefs.length;

                  return (
                    <div
                      key={commit.hash}
                      class={`wg-commit-row ${isSelected ? 'selected' : ''} ${
                        isCompareSecondary ? 'compare-secondary' : ''
                      } ${isFlashing ? 'highlighted' : ''} ${traced?.has(commit.hash) ? 'traced' : ''}`}
                      style={{ transform: `translateY(${rowIndex * rowHeight}px)` }}
                      title={tr('{0} · {1}\n{2} · {3}\nShift 连选 · Ctrl / ⌘ 多选', commit.shortHash, commit.subject, commit.author, commit.relativeTime)}
                      onClick={(e) => selectCommitRow(commit, e)}
                      onDblClick={() =>
                        vscode.postMessage({ type: 'openCommitDiff', hash: commit.hash })
                      }
                      onContextMenu={(e) => openCommitContextMenu(commit, e)}
                    >
                      <DagCell
                        rowHeight={rowHeight}
                        dag={commit.dag}
                        widthLanes={visibleMaxLanes}
                        isHead={commit.refs.some((r) => r.isCurrent)}
                        isMerge={commit.parents.length > 1}
                        isSelected={isSelected}
                      />

                      {/* Subject first — straight left edge */}
                      <div
                        class={`wg-commit-subject-wrap${
                          commit.refs.some((r) => r.isCurrent) ? ' head' : ''
                        }`}
                      >
                        <References text={commit.subject} />
                      </div>

                      {/* Ref badges right-aligned before author */}
                      {shownRefs.length > 0 && (
                        <div class="wg-commit-badges">
                          {shownRefs.map((r) => {
                            const isShort = r.name.length <= 6 && !r.syncedRemote;
                            return (
                              <span
                                key={`${r.type}:${r.name}`}
                                class={`wg-badge wg-badge-${r.isCurrent ? 'current' : r.type}${
                                  isShort ? ' wg-badge-short' : ''
                                }`}
                                title={tr('{0}{1} · 单击高亮可达历史', r.name, r.syncedRemote ? ` (${r.syncedRemote})` : '')}
                                onDblClick={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setTrace(trace?.hash === commit.hash && trace.name === r.name
                                    ? null : { hash: commit.hash, name: r.name });
                                }}
                              >
                                {r.type === 'remote' && <i class="codicon codicon-cloud" />}
                                {r.type === 'tag' && <i class="codicon codicon-tag" />}
                                {r.type === 'local' && <i class="codicon codicon-git-branch" />}
                                <span class="wg-badge-label">{r.name}</span>
                                {r.syncedRemote && (
                                  <span class="wg-badge-remote-sub">{r.syncedRemote}</span>
                                )}
                              </span>
                            );
                          })}
                          {hiddenCount > 0 && (
                            <span
                              class="wg-badge wg-badge-more"
                              title={mergedRefs
                                .slice(2)
                                .map((r) => r.name)
                                .join('\n')}
                            >
                              +{hiddenCount}
                            </span>
                          )}
                        </div>
                      )}

                      <div class="wg-commit-meta">
                        {columns.includes('hash') && <code class="wg-commit-hash">{commit.shortHash}</code>}
                        {columns.includes('author') && <>
                        <span
                          class="wg-avatar-sm"
                          style={{
                            backgroundColor: `hsl(${avatarHue(commit.author)}, 52%, 44%)`,
                          }}
                        >
                          {avatarInitial(commit.author)}
                        </span>
                        <span class="wg-author-name">{commit.author}</span>
                        </>}
                        {columns.includes('date') && <span class="wg-commit-time">{commit.relativeTime}</span>}
                      </div>
                    </div>
                  );
                })}

                {state.hasMore && (
                  <div
                    class="wg-load-more-row"
                    style={{
                      position: 'absolute',
                      top: `${commits.length * rowHeight}px`,
                      left: 0,
                      right: 0,
                    }}
                  >
                    {state.loadingMore ? (
                      <span>{tr('正在加载更多提交...')}</span>
                    ) : (
                      <button
                        class="wg-link-btn"
                        onClick={() => vscode.postMessage({ type: 'loadMore' })}
                      >
                        {tr('加载更多提交')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div
          class={`wg-resizer ${dragging === 'right' ? 'dragging' : ''}`}
          onMouseDown={() => setDragging('right')}
        />

        <div class="wg-detail-pane" style={{ width: rightWidth }}>
          <CommitDetailPane
            mode={detailMode}
            summary={detailMode === 'commit' ? selectedRow : undefined}
            commitDetail={
              detailMode === 'commit' && commitDetail?.hash === selectedHash ? commitDetail : null
            }
            rangeDetail={
              rangeDetail?.fromHash === compareHash && rangeDetail?.toHash === selectedHash
                ? rangeDetail
                : null
            }
            uncommittedFiles={state.uncommittedFiles}
            filesFocused={filesFocused}
            onCopyText={(text) => vscode.postMessage({ type: 'copyText', text })}
            onJumpCommit={jumpToCommit}
            onPickFile={(hash, path) => vscode.postMessage({ type: 'pickFile', repoId: state.activeRepoId!, hash, path })}
            onOpenCommitDiff={(hash, focusPath) =>
              vscode.postMessage({ type: 'openCommitDiff', hash, focusPath })
            }
            onOpenRangeDiff={(fromHash, toHash, focusPath) =>
              vscode.postMessage({ type: 'openRangeDiff', fromHash, toHash, focusPath })
            }
            onOpenWorkingDiff={(focusPath) =>
              vscode.postMessage({ type: 'openWorkingDiff', focusPath })
            }
          />
        </div>
      </div>

      {plan && (
        <RebaseEditor
          plan={plan}
          busy={rebaseBusy}
          close={() => setPlan(null)}
          apply={(steps) => vscode.postMessage({ type: 'applyRebase', repoId: state.activeRepoId!, steps })}
        />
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
