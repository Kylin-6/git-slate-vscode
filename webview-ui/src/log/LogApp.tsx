import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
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
import { DagCell, ROW_HEIGHT } from './DagCell';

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
  const [searchText, setSearchText] = useState('');
  const [pathText, setPathText] = useState('');

  // Selection state: 'uncommitted' | single hash | pair of hashes (Ctrl+click)
  const [selectedUncommitted, setSelectedUncommitted] = useState(false);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [compareHash, setCompareHash] = useState<string | null>(null);
  const [flashHash, setFlashHash] = useState<string | null>(null);

  const [commitDetail, setCommitDetail] = useState<CommitDetail | null>(null);
  const [rangeDetail, setRangeDetail] = useState<RangeCompareDetail | null>(null);
  const [filesFocused, setFilesFocused] = useState(false);

  // Resizable 3-column widths
  const [leftWidth, setLeftWidth] = useState(195);
  const [rightWidth, setRightWidth] = useState(360);
  const [dragging, setDragging] = useState<'left' | 'right' | null>(null);

  // Virtual list scroll metrics
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [toast, setToast] = useState<{ level: 'info' | 'error'; text: string } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const searchDebounce = useRef<number | null>(null);
  const pathDebounce = useRef<number | null>(null);

  useLayoutEffect(() => {
    const onMsg = (ev: MessageEvent<ExtToLogWebviewMessage>) => {
      const msg = ev.data;
      if (msg.type === 'state') {
        setState(msg.state);
        setSearchText(msg.state.filter.search);
        setPathText(msg.state.filter.path);
        vscode.setState({
          repoId: msg.state.activeRepoId,
          filter: msg.state.filter,
        });
      } else if (msg.type === 'totalCount') {
        setState((prev) => prev && { ...prev, totalCount: msg.count });
      } else if (msg.type === 'commitDetail') {
        setCommitDetail(msg.detail);
      } else if (msg.type === 'rangeDetail') {
        setRangeDetail(msg.detail);
      } else if (msg.type === 'focusCommit') {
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
    return () => window.removeEventListener('message', onMsg);
  }, []);

  // A status update must not reselect the first commit or fetch its details again.
  useEffect(() => {
    if (!state || state.loading || selectedUncommitted || !state.commits.length) return;
    if (selectedHash && state.commits.some((commit) => commit.hash === selectedHash)) return;
    const hash = state.commits[0].hash;
    setSelectedHash(hash);
    vscode.postMessage({ type: 'selectCommit', hash });
  }, [state?.commits, state?.loading, selectedUncommitted, selectedHash]);

  // Scroll to focused commit when state commits list updates
  useEffect(() => {
    if (!flashHash || !state || !viewportRef.current) return;
    const idx = state.commits.findIndex((c) => c.hash === flashHash);
    if (idx !== -1) {
      const targetTop = Math.max(0, idx * ROW_HEIGHT - viewportHeight / 3);
      viewportRef.current.scrollTop = targetTop;
      setScrollTop(targetTop);
    }
  }, [flashHash, state?.commits.length]);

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
      if (inInput) return;

      if (e.key === 'Tab') {
        e.preventDefault();
        setFilesFocused((prev) => !prev);
        return;
      }

      if (!state || state.commits.length === 0) return;

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setFilesFocused(false);
        const currIdx = selectedHash
          ? state.commits.findIndex((c) => c.hash === selectedHash)
          : -1;
        const nextIdx =
          e.key === 'ArrowDown'
            ? Math.min(state.commits.length - 1, currIdx + 1)
            : Math.max(0, currIdx - 1);
        const nextCommit = state.commits[nextIdx];
        if (nextCommit) {
          setSelectedUncommitted(false);
          setCompareHash(null);
          setRangeDetail(null);
          setSelectedHash(nextCommit.hash);
          vscode.postMessage({ type: 'selectCommit', hash: nextCommit.hash });

          if (viewportRef.current) {
            const top = nextIdx * ROW_HEIGHT;
            const bottom = top + ROW_HEIGHT;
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
  }, [state, selectedHash, compareHash, viewportHeight]);

  const commits = state?.commits ?? [];

  // Virtual window calculation
  const totalHeight = commits.length * ROW_HEIGHT + (state?.hasMore ? 36 : 0);
  const overscan = 12;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - overscan);
  const endIndex = Math.min(
    commits.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + overscan,
  );
  const visibleCommits = commits.slice(startIndex, endIndex);

  // Dynamic compact DAG width based on visible viewport rows (no huge blank gutter!)
  const visibleMaxLanes = useMemo(() => {
    let m = 1;
    for (let i = 0; i < visibleCommits.length; i++) {
      if (visibleCommits[i].dag.maxLanes > m) m = visibleCommits[i].dag.maxLanes;
    }
    return Math.min(m, 10);
  }, [visibleCommits]);

  const updateFilter = (patch: Partial<GitLogFilter>) => {
    if (!state) return;
    const next: GitLogFilter = { ...state.filter, ...patch };
    vscode.postMessage({ type: 'setFilter', filter: next });
  };

  const handleSearchInput = (val: string) => {
    setSearchText(val);
    if (searchDebounce.current) window.clearTimeout(searchDebounce.current);
    searchDebounce.current = window.setTimeout(() => {
      updateFilter({ search: val });
    }, 240);
  };

  const handlePathInput = (val: string) => {
    setPathText(val);
    if (pathDebounce.current) window.clearTimeout(pathDebounce.current);
    pathDebounce.current = window.setTimeout(() => {
      updateFilter({ path: val });
    }, 260);
  };

  const jumpToCommit = (hash: string) => {
    setSelectedUncommitted(false);
    setCompareHash(null);
    setRangeDetail(null);
    setSelectedHash(hash);
    setFlashHash(hash);
    setTimeout(() => setFlashHash(null), 1500);
    vscode.postMessage({ type: 'selectCommit', hash });
  };

  const selectCommitRow = (commit: GitLogCommitRow, e: MouseEvent) => {
    setSelectedUncommitted(false);
    setFilesFocused(false);
    if ((e.ctrlKey || e.metaKey) && selectedHash && selectedHash !== commit.hash) {
      setCompareHash(commit.hash);
      vscode.postMessage({ type: 'compareCommits', hashA: commit.hash, hashB: selectedHash });
      return;
    }
    setCompareHash(null);
    setRangeDetail(null);
    setSelectedHash(commit.hash);
    vscode.postMessage({ type: 'selectCommit', hash: commit.hash });
  };

  const openCommitContextMenu = (commit: GitLogCommitRow, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const items: ContextMenuState['items'] = [
      {
        label: `Checkout (${commit.shortHash})`,
        action: () => vscode.postMessage({ type: 'checkout', ref: commit.hash }),
      },
      {
        label: '从此提交新建分支...',
        action: () => vscode.postMessage({ type: 'createBranch', hash: commit.hash }),
      },
      'sep',
      {
        label: 'Cherry-pick 此提交',
        action: () => vscode.postMessage({ type: 'cherryPick', hash: commit.hash }),
      },
      {
        label: 'Revert 此提交',
        action: () => vscode.postMessage({ type: 'revert', hash: commit.hash }),
      },
      'sep',
      {
        label: 'Reset 到此提交 (Soft)',
        action: () => vscode.postMessage({ type: 'reset', hash: commit.hash, mode: 'soft' }),
      },
      {
        label: 'Reset 到此提交 (Mixed)',
        action: () => vscode.postMessage({ type: 'reset', hash: commit.hash, mode: 'mixed' }),
      },
      {
        label: 'Reset 到此提交 (Hard)',
        action: () => vscode.postMessage({ type: 'reset', hash: commit.hash, mode: 'hard' }),
      },
      'sep',
      {
        label: '创建标签 (Tag)...',
        action: () => vscode.postMessage({ type: 'createTag', hash: commit.hash }),
      },
      {
        label: '与当前工作区对比',
        action: () => vscode.postMessage({ type: 'openRangeDiff', fromHash: commit.hash }),
      },
      'sep',
      {
        label: `复制提交号 (${commit.shortHash})`,
        action: () => vscode.postMessage({ type: 'copyText', text: commit.hash }),
      },
      {
        label: '复制提交说明',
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
    const opts: DropdownOption[] = [{ value: '', label: '全部' }];
    if (!state) return opts;
    for (const b of state.refs.localBranches) {
      opts.push({
        value: b.name,
        label: b.name,
        group: '本地分支',
        icon: 'codicon-git-branch',
        description: b.isCurrent ? '当前' : undefined,
      });
    }
    for (const b of state.refs.remoteBranches) {
      opts.push({
        value: b.name,
        label: b.name,
        group: '远程分支',
        icon: 'codicon-cloud',
      });
    }
    return opts;
  }, [state?.refs.localBranches, state?.refs.remoteBranches]);

  const authorOptions: DropdownOption[] = useMemo(() => {
    const opts: DropdownOption[] = [{ value: '', label: '全部' }];
    if (!state) return opts;
    for (const a of state.refs.authors) {
      opts.push({ value: a, label: a, icon: 'codicon-account' });
    }
    return opts;
  }, [state?.refs.authors]);

  const dateOptions: DropdownOption[] = useMemo(
    () => [
      { value: 'all', label: '全部' },
      { value: 'today', label: '今天' },
      { value: '7d', label: '7 天内' },
      { value: '30d', label: '30 天内' },
      { value: '1y', label: '一年内' },
    ],
    [],
  );

  const hasActiveFilter = Boolean(
    state &&
      (state.filter.search ||
        state.filter.branch ||
        state.filter.author ||
        state.filter.date !== 'all' ||
        state.filter.path),
  );

  const clearAllFilters = () => {
    setSearchText('');
    setPathText('');
    updateFilter({ search: '', branch: '', author: '', date: 'all', path: '' });
  };

  if (!state) {
    return <div class="wg-empty">正在加载 Git 日志...</div>;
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
      ? `${state.totalCount} 个提交`
      : `${commits.length}${state.hasMore ? '+' : ''} 个提交`;

  const detailMode = selectedUncommitted
    ? 'uncommitted'
    : compareHash && selectedHash
      ? 'range'
      : selectedHash
        ? 'commit'
        : 'empty';

  return (
    <div class="wg-log-root">
      {/* Single-row flat filter bar */}
      <div class="wg-log-toolbar">
        {state.repos.length > 1 && (
          <DropdownSelect
            value={state.activeRepoId ?? ''}
            options={repoOptions}
            triggerIcon="codicon-repo"
            searchable={state.repos.length > 6}
            searchPlaceholder="筛选仓库..."
            title="切换 Git 仓库"
            minMenuWidth={180}
            onChange={(repoId) => vscode.postMessage({ type: 'selectRepo', repoId })}
          />
        )}

        <div class="wg-log-search-box">
          <i class="codicon codicon-search" />
          <input
            type="text"
            placeholder="按说明或提交号筛选"
            value={searchText}
            onInput={(e) => handleSearchInput((e.currentTarget as HTMLInputElement).value)}
          />
          {searchText && (
            <button
              class="wg-input-clear"
              title="清除搜索"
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
            prefix="分支"
            value={state.filter.branch}
            options={branchOptions}
            active={Boolean(state.filter.branch)}
            searchPlaceholder="搜索本地或远程分支..."
            title="按分支筛选"
            minMenuWidth={240}
            onChange={(branch) => updateFilter({ branch })}
          />

          <DropdownSelect
            prefix="作者"
            value={state.filter.author}
            options={authorOptions}
            active={Boolean(state.filter.author)}
            searchPlaceholder="搜索作者..."
            title="按作者筛选"
            minMenuWidth={200}
            onChange={(author) => updateFilter({ author })}
          />

          <DropdownSelect
            prefix="日期"
            value={state.filter.date}
            options={dateOptions}
            active={state.filter.date !== 'all'}
            searchable={false}
            title="按日期范围筛选"
            minMenuWidth={140}
            onChange={(date) => updateFilter({ date: date as DateFilterPreset })}
          />

          <div class={`wg-path-chip ${pathText ? 'active' : ''}`} title="按文件或目录路径筛选">
            <i class="codicon codicon-file-directory" />
            <input
              type="text"
              placeholder="路径"
              value={pathText}
              onInput={(e) => handlePathInput((e.currentTarget as HTMLInputElement).value)}
            />
            {pathText && (
              <button
                class="wg-input-clear"
                title="清除路径"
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
              title="重置所有筛选条件"
              onClick={clearAllFilters}
            >
              <i class="codicon codicon-clear-all" />
              <span>重置</span>
            </button>
          )}
        </div>

        <div class="wg-log-toolbar-right">
          <span class="wg-commit-count">{countLabel}</span>
          <button
            class="wg-icon-btn"
            title="刷新日志"
            disabled={state.loading}
            onClick={() => vscode.postMessage({ type: 'refresh' })}
          >
            <i class="codicon codicon-refresh" />
          </button>
        </div>
      </div>

      {state.loading && <div class="wg-busy-bar" />}

      {/* Main 3-column layout */}
      <div class="wg-log-panes">
        <div style={{ width: `${leftWidth}px`, flexShrink: 0, height: '100%' }}>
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
                  label: `应用贮藏 (${ref})`,
                  action: () => vscode.postMessage({ type: 'stashApply', ref }),
                },
                {
                  label: `弹出贮藏 (${ref})`,
                  action: () => vscode.postMessage({ type: 'stashPop', ref }),
                },
                'sep',
                {
                  label: `删除贮藏 (${ref})`,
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
          {state.uncommittedCount > 0 && (
            <div
              class={`wg-uncommitted-row ${selectedUncommitted ? 'selected' : ''}`}
              onClick={() => {
                setSelectedUncommitted(true);
                setCompareHash(null);
              }}
              onDblClick={() => vscode.postMessage({ type: 'openWorkingDiff' })}
            >
              <span class="wg-uncommitted-dot" />
              <span style={{ fontWeight: 600 }}>未提交的更改</span>
              <span class="wg-uncommitted-count">{state.uncommittedCount} 个文件</span>
            </div>
          )}

          <div
            ref={viewportRef}
            class="wg-vlist-viewport"
            tabIndex={0}
            onScroll={onViewportScroll}
          >
            {commits.length === 0 && !state.loading ? (
              <div class="wg-empty">没有符合当前筛选条件的提交</div>
            ) : (
              <div class="wg-vlist-spacer" style={{ height: `${totalHeight}px` }}>
                {visibleCommits.map((commit, offset) => {
                  const rowIndex = startIndex + offset;
                  const isSelected = !selectedUncommitted && selectedHash === commit.hash;
                  const isCompareSecondary = !selectedUncommitted && compareHash === commit.hash;
                  const isFlashing = flashHash === commit.hash;

                  const mergedRefs = mergeRefBadges(commit.refs);
                  const shownRefs = mergedRefs.slice(0, 2);
                  const hiddenCount = mergedRefs.length - shownRefs.length;

                  return (
                    <div
                      key={commit.hash}
                      class={`wg-commit-row ${isSelected ? 'selected' : ''} ${
                        isCompareSecondary ? 'compare-secondary' : ''
                      } ${isFlashing ? 'highlighted' : ''}`}
                      style={{ transform: `translateY(${rowIndex * ROW_HEIGHT}px)` }}
                      title={`${commit.shortHash} · ${commit.subject}\n${commit.author} · ${commit.relativeTime}`}
                      onClick={(e) => selectCommitRow(commit, e)}
                      onDblClick={() =>
                        vscode.postMessage({ type: 'openCommitDiff', hash: commit.hash })
                      }
                      onContextMenu={(e) => openCommitContextMenu(commit, e)}
                    >
                      <DagCell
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
                        {commit.subject}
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
                                title={r.syncedRemote ? `${r.name} (${r.syncedRemote})` : r.name}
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
                        <span
                          class="wg-avatar-sm"
                          style={{
                            backgroundColor: `hsl(${avatarHue(commit.author)}, 52%, 44%)`,
                          }}
                        >
                          {avatarInitial(commit.author)}
                        </span>
                        <span class="wg-author-name">{commit.author}</span>
                        <span class="wg-commit-time">{commit.relativeTime}</span>
                      </div>
                    </div>
                  );
                })}

                {state.hasMore && (
                  <div
                    class="wg-load-more-row"
                    style={{
                      position: 'absolute',
                      top: `${commits.length * ROW_HEIGHT}px`,
                      left: 0,
                      right: 0,
                    }}
                  >
                    {state.loadingMore ? (
                      <span>正在加载更多提交...</span>
                    ) : (
                      <button
                        class="wg-link-btn"
                        onClick={() => vscode.postMessage({ type: 'loadMore' })}
                      >
                        加载更多提交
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

        <div style={{ width: `${rightWidth}px`, flexShrink: 0, height: '100%' }}>
          <CommitDetailPane
            mode={detailMode}
            commitDetail={commitDetail}
            rangeDetail={rangeDetail}
            uncommittedFiles={state.uncommittedFiles}
            filesFocused={filesFocused}
            onCopyText={(text) => vscode.postMessage({ type: 'copyText', text })}
            onJumpCommit={jumpToCommit}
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
  );
}
