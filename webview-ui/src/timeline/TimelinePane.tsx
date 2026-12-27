import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  CommitWebviewMessage,
  DagRowLayout,
  GitLogCommitRow,
  TimelineSidebarState,
} from '../../../src/shared/protocol';

/** GitSlate custom 14px geometric line icons (distinct from VS Code built-in codicons) */
function IconSlateBranch({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="4.5" cy="3.8" r="1.7" stroke="currentColor" stroke-width="1.5" />
      <circle cx="4.5" cy="12.2" r="1.7" stroke="currentColor" stroke-width="1.5" />
      <circle cx="11.8" cy="6.8" r="1.7" stroke="currentColor" stroke-width="1.5" />
      <path d="M4.5 5.5V10.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
      <path
        d="M4.5 9.6C4.5 7.8 6.5 6.8 10.1 6.8"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
      />
    </svg>
  );
}

function IconSearch({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7.2" cy="7.2" r="4.4" stroke="currentColor" stroke-width="1.5" />
      <path
        d="M10.5 10.5L13.6 13.6"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
      />
    </svg>
  );
}

function IconHeadRing({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="4" stroke="currentColor" stroke-width="1.8" />
    </svg>
  );
}

function IconExpandLog({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M9.5 2.5H13.5V6.5M13.3 2.7L8.2 7.8"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M7 3.2H4.2C3.37 3.2 2.7 3.87 2.7 4.7V11.8C2.7 12.63 3.37 13.3 4.2 13.3H11.3C12.13 13.3 12.8 12.63 12.8 11.8V9"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
      />
    </svg>
  );
}

function IconMoreDots() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="3.5" cy="8" r="1.2" fill="currentColor" />
      <circle cx="8" cy="8" r="1.2" fill="currentColor" />
      <circle cx="12.5" cy="8" r="1.2" fill="currentColor" />
    </svg>
  );
}

function IconCommitDiff() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect
        x="2.5"
        y="2.5"
        width="11"
        height="11"
        rx="2"
        stroke="currentColor"
        stroke-width="1.4"
      />
      <path
        d="M8 5.2V8.8M6.2 7H9.8M6.2 10.8H9.8"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
      />
    </svg>
  );
}

function IconHeadDot() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <circle cx="6" cy="6" r="3.4" stroke="currentColor" stroke-width="1.7" />
      <circle cx="6" cy="6" r="1.2" fill="currentColor" />
    </svg>
  );
}

const ROW_HEIGHT = 23;
const LANE_WIDTH = 11;
const LEFT_PAD = 10;
const STORAGE_HEIGHT_KEY = 'gitslate.timelinePaneHeight';
const STORAGE_COLLAPSED_KEY = 'gitslate.timelinePaneCollapsed';

const COLOR_LOCAL = 'var(--wg-dag-0, #569cd6)';
const COLOR_BASE = 'var(--wg-dag-1, #73c991)';
const LANE_PALETTE = [
  'var(--wg-dag-0, #569cd6)',
  'var(--wg-dag-1, #73c991)',
  'var(--wg-dag-2, #4ec9b0)',
  'var(--wg-dag-3, #e2c08d)',
  'var(--wg-dag-4, #c586c0)',
  'var(--wg-dag-5, #f48771)',
  'var(--wg-dag-6, #d7ba7d)',
  'var(--wg-dag-7, #75beff)',
];

function laneX(lane: number): number {
  return LEFT_PAD + lane * LANE_WIDTH;
}

function laneColor(idx: number): string {
  return LANE_PALETTE[((idx % LANE_PALETTE.length) + LANE_PALETTE.length) % LANE_PALETTE.length];
}

interface TimelinePill {
  kind: 'local' | 'remote-synced' | 'remote-base' | 'tag' | 'more';
  label: string;
  title: string;
  isCurrent?: boolean;
}

function stripRemotePrefix(remoteName: string): string {
  const slash = remoteName.indexOf('/');
  return slash === -1 ? remoteName : remoteName.slice(slash + 1);
}

function buildTimelinePills(commit: GitLogCommitRow): TimelinePill[] {
  if (!commit.refs.length) return [];

  const locals = commit.refs.filter((r) => r.type === 'local' || r.type === 'head');
  const remotes = commit.refs.filter((r) => r.type === 'remote');
  const tags = commit.refs.filter((r) => r.type === 'tag');

  locals.sort((a, b) => Number(Boolean(b.isCurrent)) - Number(Boolean(a.isCurrent)));

  const matchedRemotes = new Set<string>();
  const pills: TimelinePill[] = [];

  for (const loc of locals) {
    pills.push({
      kind: 'local',
      label: loc.name,
      title: loc.isCurrent ? `当前分支: ${loc.name}` : `本地分支: ${loc.name}`,
      isCurrent: Boolean(loc.isCurrent),
    });

    const syncedRemote = remotes.find(
      (rem) => !matchedRemotes.has(rem.name) && stripRemotePrefix(rem.name) === loc.name,
    );
    if (syncedRemote) {
      matchedRemotes.add(syncedRemote.name);
      pills.push({
        kind: 'remote-synced',
        label: '',
        title: `远程跟踪分支: ${syncedRemote.name}`,
      });
    }
  }

  for (const rem of remotes) {
    if (matchedRemotes.has(rem.name)) continue;
    pills.push({
      kind: 'remote-base',
      label: rem.name,
      title: `远程分支: ${rem.name}`,
    });
  }

  for (const tag of tags) {
    pills.push({
      kind: 'tag',
      label: tag.name,
      title: `标签: ${tag.name}`,
    });
  }

  let namedCount = 0;
  const visible: TimelinePill[] = [];
  const hidden: TimelinePill[] = [];

  for (const p of pills) {
    if (p.kind === 'remote-synced') {
      if (visible.length > 0 && visible[visible.length - 1].kind === 'local') {
        visible.push(p);
      } else {
        hidden.push(p);
      }
      continue;
    }
    if (namedCount < 2) {
      visible.push(p);
      namedCount += 1;
    } else {
      hidden.push(p);
    }
  }

  if (hidden.length > 0) {
    visible.push({
      kind: 'more',
      label: `+${hidden.length}`,
      title: hidden.map((h) => h.title).join('\n'),
    });
  }

  return visible;
}

function TimelineGraphCell({
  dag,
  isHead,
  isMerge,
  rowIdx,
  baseIdx,
  baseLane,
}: {
  dag: DagRowLayout;
  isHead: boolean;
  isMerge: boolean;
  rowIdx: number;
  baseIdx: number;
  baseLane: number;
}) {
  const cy = ROW_HEIGHT / 2;
  const cx = laneX(dag.lane);
  // Size tightly per row so linear commits sit right next to the rail with zero wasted gap
  const rowLanes = Math.max(1, Math.min(6, dag.maxLanes));
  const svgWidth = LEFT_PAD * 2 + (rowLanes - 1) * LANE_WIDTH;

  const isOnBaseSegment = baseIdx >= 0 && rowIdx >= baseIdx && dag.lane === baseLane;
  const nodeColor = isOnBaseSegment ? COLOR_BASE : laneColor(dag.colorIndex);

  const edgeColorFor = (
    edgeLaneFrom: number,
    edgeLaneTo: number,
    defaultColorIdx: number,
    kind: 'in' | 'out' | 'pass',
  ): string => {
    if (baseIdx >= 0 && edgeLaneFrom === baseLane && edgeLaneTo === baseLane) {
      if (kind === 'in' && rowIdx > baseIdx) return COLOR_BASE;
      if (kind === 'out' && rowIdx >= baseIdx) return COLOR_BASE;
      if (kind === 'pass' && rowIdx > baseIdx) return COLOR_BASE;
    }
    return laneColor(defaultColorIdx);
  };

  return (
    <svg
      class="wg-tl-svg"
      width={svgWidth}
      height={ROW_HEIGHT}
      viewBox={`0 0 ${svgWidth} ${ROW_HEIGHT}`}
      aria-hidden="true"
    >
      {dag.passThrough.map((edge, idx) => {
        const x1 = laneX(edge.fromLane);
        const x2 = laneX(edge.toLane);
        const d =
          x1 === x2
            ? `M ${x1} 0 L ${x2} ${ROW_HEIGHT}`
            : `M ${x1} 0 C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${ROW_HEIGHT}`;
        return (
          <path
            key={`p-${idx}`}
            d={d}
            fill="none"
            stroke={edgeColorFor(edge.fromLane, edge.toLane, edge.colorIndex, 'pass')}
            stroke-width="1.5"
            stroke-linecap="round"
            opacity="0.72"
          />
        );
      })}

      {dag.incoming.map((edge, idx) => {
        const x1 = laneX(edge.fromLane);
        const x2 = laneX(edge.toLane);
        const d =
          x1 === x2
            ? `M ${x1} 0 L ${x2} ${cy}`
            : `M ${x1} 0 C ${x1} ${cy * 0.65}, ${x2} ${cy * 0.35}, ${x2} ${cy}`;
        return (
          <path
            key={`i-${idx}`}
            d={d}
            fill="none"
            stroke={edgeColorFor(edge.fromLane, edge.toLane, edge.colorIndex, 'in')}
            stroke-width="1.5"
            stroke-linecap="round"
          />
        );
      })}

      {dag.outgoing.map((edge, idx) => {
        const x1 = laneX(edge.fromLane);
        const x2 = laneX(edge.toLane);
        const d =
          x1 === x2
            ? `M ${x1} ${cy} L ${x2} ${ROW_HEIGHT}`
            : `M ${x1} ${cy} C ${x1} ${cy + cy * 0.65}, ${x2} ${cy + cy * 0.35}, ${x2} ${ROW_HEIGHT}`;
        return (
          <path
            key={`o-${idx}`}
            d={d}
            fill="none"
            stroke={edgeColorFor(edge.fromLane, edge.toLane, edge.colorIndex, 'out')}
            stroke-width="1.5"
            stroke-linecap="round"
          />
        );
      })}

      <circle class="wg-tl-node-halo" cx={cx} cy={cy} r={isHead ? 5.6 : 5.0} />

      {isHead ? (
        <circle
          cx={cx}
          cy={cy}
          r={4.0}
          class="wg-tl-node-head-fill"
          stroke={nodeColor}
          stroke-width="1.9"
        />
      ) : isMerge ? (
        <>
          <circle
            cx={cx}
            cy={cy}
            r={3.8}
            class="wg-tl-node-head-fill"
            stroke={nodeColor}
            stroke-width="1.7"
          />
          <circle cx={cx} cy={cy} r={1.5} fill={nodeColor} />
        </>
      ) : (
        <circle cx={cx} cy={cy} r={3.5} fill={nodeColor} />
      )}
    </svg>
  );
}

export type TimelineMenuItems = Array<{ label: string; action: () => void } | 'sep'>;

function readSavedHeight(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_HEIGHT_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 96 && n <= 680) return n;
  } catch {
    // ignore storage errors
  }
  return 240;
}

function readSavedCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function TimelinePane({
  timeline,
  headOid,
  busy,
  postMessage,
  onOpenMenu,
}: {
  timeline: TimelineSidebarState;
  headOid: string | null;
  busy: boolean;
  postMessage: (msg: CommitWebviewMessage) => void;
  onOpenMenu: (e: MouseEvent, items: TimelineMenuItems) => void;
}) {
  const [collapsed, setCollapsed] = useState<boolean>(readSavedCollapsed);
  const [height, setHeight] = useState<number>(readSavedHeight);
  const [dragging, setDragging] = useState(false);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [showFilter, setShowFilter] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const [hoverTip, setHoverTip] = useState<{
    commit: GitLogCommitRow;
    top: number;
    placeAbove: boolean;
  } | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const clearHoverTip = () => {
    if (hoverTimer.current) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    setHoverTip(null);
  };

  useEffect(() => () => clearHoverTip(), []);

  const scheduleHoverTip = (commit: GitLogCommitRow, rowEl: HTMLElement) => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      const rect = rowEl.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const placeAbove = spaceBelow < 110 && rect.top > 110;
      setHoverTip({
        commit,
        top: placeAbove ? rect.top - 6 : rect.bottom + 4,
        placeAbove,
      });
    }, 380);
  };

  const commits = timeline.commits;
  const queryLower = filterQuery.trim().toLowerCase();
  const visibleCommits = useMemo(() => {
    if (!queryLower) return commits;
    return commits.filter(
      (c) =>
        c.subject.toLowerCase().includes(queryLower) ||
        c.shortHash.toLowerCase().includes(queryLower) ||
        c.hash.toLowerCase().startsWith(queryLower) ||
        c.author.toLowerCase().includes(queryLower) ||
        c.refs.some((r) => r.name.toLowerCase().includes(queryLower)),
    );
  }, [commits, queryLower]);

  const { baseIdx, baseLane } = useMemo(() => {
    if (queryLower || timeline.branchScope !== 'auto' || !timeline.baseCommitHash) {
      return { baseIdx: -1, baseLane: 0 };
    }
    const idx = visibleCommits.findIndex((c) => c.hash === timeline.baseCommitHash);
    if (idx <= 0) {
      return { baseIdx: -1, baseLane: 0 };
    }
    return { baseIdx: idx, baseLane: visibleCommits[idx].dag.lane };
  }, [visibleCommits, queryLower, timeline.branchScope, timeline.baseCommitHash]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const startResize = (e: MouseEvent) => {
    if (collapsed) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    setDragging(true);

    const onMove = (ev: MouseEvent) => {
      const delta = startY - ev.clientY;
      const maxH = Math.max(140, window.innerHeight - 310);
      const nextH = Math.max(96, Math.min(maxH, startH + delta));
      setHeight(nextH);
    };

    const onUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setDragging(false);
      const delta = startY - ev.clientY;
      const maxH = Math.max(140, window.innerHeight - 310);
      const finalH = Math.max(96, Math.min(maxH, startH + delta));
      try {
        window.localStorage.setItem(STORAGE_HEIGHT_KEY, String(Math.round(finalH)));
      } catch {
        // ignore
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const focusHead = () => {
    if (collapsed) toggleCollapsed();
    if (filterQuery) setFilterQuery('');
    const targetHash = headOid ?? commits[0]?.hash ?? null;
    if (targetHash) setSelectedHash(targetHash);
    if (listRef.current) {
      const idx = targetHash ? commits.findIndex((c) => c.hash === targetHash) : 0;
      listRef.current.scrollTo({ top: Math.max(0, idx * ROW_HEIGHT), behavior: 'smooth' });
    }
  };

  const openMoreMenu = (e: MouseEvent) => {
    onOpenMenu(e, [
      {
        label: timeline.branchScope === 'all' ? '切换为：自动（当前分支）' : '切换为：全部分支图',
        action: () => postMessage({ type: 'timelineToggleAll' }),
      },
      {
        label: '选择指定分支...',
        action: () => postMessage({ type: 'timelineSelectBranch' }),
      },
      'sep',
      {
        label: '刷新时间线',
        action: () => postMessage({ type: 'timelineRefresh' }),
      },
      {
        label: '抓取远程 (Fetch)',
        action: () => postMessage({ type: 'syncAction', action: 'fetch' }),
      },
      {
        label: '拉取 (Pull)',
        action: () => postMessage({ type: 'syncAction', action: 'pull' }),
      },
      {
        label: '推送 (Push)',
        action: () => postMessage({ type: 'syncAction', action: 'push' }),
      },
    ]);
  };

  const openCommitMenu = (e: MouseEvent, commit: GitLogCommitRow) => {
    clearHoverTip();
    setSelectedHash(commit.hash);
    onOpenMenu(e, [
      {
        label: '打开更改 (Diff)',
        action: () => postMessage({ type: 'timelineOpenCommitDiff', hash: commit.hash }),
      },
      {
        label: '在 Git 日志中定位',
        action: () => postMessage({ type: 'timelineOpenInGitLog', hash: commit.hash }),
      },
      {
        label: '与当前工作区对比',
        action: () => postMessage({ type: 'timelineOpenRangeDiff', fromHash: commit.hash }),
      },
      'sep',
      {
        label: `Checkout (${commit.shortHash})`,
        action: () => postMessage({ type: 'timelineCheckout', ref: commit.hash }),
      },
      {
        label: '从此提交新建分支...',
        action: () => postMessage({ type: 'timelineCreateBranch', hash: commit.hash }),
      },
      {
        label: '创建标签...',
        action: () => postMessage({ type: 'timelineCreateTag', hash: commit.hash }),
      },
      'sep',
      {
        label: 'Cherry-pick',
        action: () => postMessage({ type: 'timelineCherryPick', hash: commit.hash }),
      },
      {
        label: 'Revert',
        action: () => postMessage({ type: 'timelineRevert', hash: commit.hash }),
      },
      {
        label: 'Reset (Soft)',
        action: () => postMessage({ type: 'timelineReset', hash: commit.hash, mode: 'soft' }),
      },
      {
        label: 'Reset (Mixed)',
        action: () => postMessage({ type: 'timelineReset', hash: commit.hash, mode: 'mixed' }),
      },
      {
        label: 'Reset (Hard)',
        action: () => postMessage({ type: 'timelineReset', hash: commit.hash, mode: 'hard' }),
      },
      'sep',
      {
        label: `复制提交号 (${commit.shortHash})`,
        action: () => postMessage({ type: 'copyText', text: commit.hash }),
      },
      {
        label: '复制提交说明',
        action: () => postMessage({ type: 'copyText', text: commit.subject }),
      },
    ]);
  };

  const handleScroll = (e: Event) => {
    clearHoverTip();
    if (!timeline.hasMore || timeline.loading || timeline.loadingMore) return;
    const el = e.currentTarget as HTMLDivElement;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 140) {
      postMessage({ type: 'timelineLoadMore' });
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (!visibleCommits.length) return;
    const curIdx = selectedHash ? visibleCommits.findIndex((c) => c.hash === selectedHash) : -1;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = visibleCommits[Math.min(visibleCommits.length - 1, curIdx + 1)];
      if (next) setSelectedHash(next.hash);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = visibleCommits[Math.max(0, curIdx <= 0 ? 0 : curIdx - 1)];
      if (prev) setSelectedHash(prev.hash);
    } else if (e.key === 'Enter' && selectedHash) {
      e.preventDefault();
      postMessage({ type: 'timelineOpenCommitDiff', hash: selectedHash });
    }
  };

  const toggleFilter = () => {
    if (collapsed) toggleCollapsed();
    if (showFilter) {
      setShowFilter(false);
      setFilterQuery('');
    } else {
      setShowFilter(true);
      window.setTimeout(() => filterInputRef.current?.focus(), 0);
    }
  };

  const scopeLabel =
    timeline.branchScope === 'auto'
      ? '自动'
      : timeline.branchScope === 'all'
        ? '全部'
        : timeline.branchScope;

  return (
    <div
      class={`wg-tl-pane${collapsed ? ' collapsed' : ''}${dragging ? ' dragging' : ''}`}
      style={collapsed ? undefined : { height: `${height}px` }}
    >
      {!collapsed && (
        <div
          class="wg-tl-splitter"
          title="拖动调整时间线高度"
          onMouseDown={startResize}
        />
      )}

      <div class="wg-tl-header" onClick={toggleCollapsed}>
        <i class={`codicon ${collapsed ? 'codicon-chevron-right' : 'codicon-chevron-down'}`} />
        <span class="wg-tl-title">时间线</span>
        <button
          class={`wg-tl-scope-btn${timeline.branchScope !== 'auto' ? ' active' : ''}`}
          title={`当前显示范围: ${scopeLabel}（点击切换分支范围）`}
          onClick={(e) => {
            e.stopPropagation();
            postMessage({ type: 'timelineSelectBranch' });
          }}
        >
          <IconSlateBranch size={11} />
          <span class="wg-tl-scope-text">{scopeLabel}</span>
          <i class="codicon codicon-chevron-down wg-tl-scope-caret" />
        </button>

        <div class="wg-tl-header-actions" onClick={(e) => e.stopPropagation()}>
          <button
            class={`wg-tl-pill-btn${showFilter || queryLower ? ' active' : ''}`}
            title="筛选提交（说明 / 提交号 / 作者 / 分支）"
            onClick={toggleFilter}
          >
            <IconSearch size={11} />
            <span class="wg-tl-btn-label wg-tl-label-wide">筛选</span>
          </button>
          <button
            class="wg-tl-pill-btn head-btn"
            title="定位到当前提交 (HEAD)"
            onClick={focusHead}
          >
            <IconHeadRing size={10} />
            <span class="wg-tl-btn-label">HEAD</span>
          </button>
          <button
            class="wg-tl-pill-btn accent-btn"
            title="在独立窗口打开完整 Git 日志"
            onClick={() =>
              postMessage({
                type: 'openGitLog',
                branchFilter:
                  timeline.branchScope !== 'auto' && timeline.branchScope !== 'all'
                    ? timeline.branchScope
                    : undefined,
              })
            }
          >
            <span class="wg-tl-btn-label">日志</span>
            <IconExpandLog size={11} />
          </button>
          <button
            class="wg-tl-hdr-btn"
            title="更多操作（全部分支 / 刷新 / 同步）"
            disabled={busy}
            onClick={openMoreMenu}
          >
            <IconMoreDots />
          </button>
        </div>
      </div>

      {!collapsed && showFilter && (
        <div class="wg-tl-filter-bar">
          <IconSearch size={11} />
          <input
            ref={filterInputRef}
            type="text"
            class="wg-tl-filter-input"
            placeholder="筛选说明、提交号、作者或分支..."
            value={filterQuery}
            onInput={(e) => setFilterQuery((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setShowFilter(false);
                setFilterQuery('');
              }
            }}
          />
          {queryLower && (
            <span class="wg-tl-filter-count">
              {visibleCommits.length}/{commits.length}
            </span>
          )}
          <button
            class="wg-tl-filter-clear"
            aria-label="关闭筛选"
            onClick={() => {
              if (filterQuery) {
                setFilterQuery('');
                filterInputRef.current?.focus();
              } else {
                setShowFilter(false);
              }
            }}
          >
            <i class="codicon codicon-close" />
          </button>
        </div>
      )}

      {!collapsed && (
        <div
          class="wg-tl-list"
          ref={listRef}
          tabIndex={0}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
        >
          {timeline.loading && commits.length === 0 ? (
            <div class="wg-tl-empty">正在加载提交历史...</div>
          ) : visibleCommits.length === 0 ? (
            <div class="wg-tl-empty">{queryLower ? '未找到匹配的提交' : '暂无提交记录'}</div>
          ) : (
            <>
              {visibleCommits.map((commit, rowIdx) => {
                const isHead =
                  (headOid != null && commit.hash === headOid) ||
                  commit.refs.some((r) => r.isCurrent);
                const isSelected = selectedHash === commit.hash;
                const isMerge = commit.parents.length > 1;
                const pills = buildTimelinePills(commit);

                return (
                  <div
                    key={commit.hash}
                    class={`wg-tl-row${isHead ? ' head' : ''}${isSelected ? ' selected' : ''}`}
                    onMouseEnter={(e) => scheduleHoverTip(commit, e.currentTarget as HTMLElement)}
                    onMouseLeave={clearHoverTip}
                    onClick={() => {
                      clearHoverTip();
                      setSelectedHash(commit.hash);
                    }}
                    onDblClick={() => {
                      clearHoverTip();
                      postMessage({ type: 'timelineOpenCommitDiff', hash: commit.hash });
                    }}
                    onContextMenu={(e) => openCommitMenu(e, commit)}
                  >
                    <TimelineGraphCell
                      dag={commit.dag}
                      isHead={isHead}
                      isMerge={isMerge}
                      rowIdx={rowIdx}
                      baseIdx={baseIdx}
                      baseLane={baseLane}
                    />

                    <span class="wg-tl-subject">{commit.subject || '(无提交说明)'}</span>

                    {pills.length > 0 && (
                      <div class="wg-tl-pills">
                        {pills.map((pill, pIdx) => (
                          <span
                            key={`${commit.hash}-p-${pIdx}`}
                            class={`wg-tl-pill ${pill.kind}${pill.isCurrent ? ' current' : ''}${
                              pill.label.length > 0 && pill.label.length <= 6 ? ' short' : ''
                            }`}
                          >
                            {pill.kind === 'local' &&
                              (pill.isCurrent ? (
                                <IconHeadDot />
                              ) : (
                                <IconSlateBranch size={10} />
                              ))}
                            {(pill.kind === 'remote-synced' || pill.kind === 'remote-base') && (
                              <i class="codicon codicon-cloud" />
                            )}
                            {pill.kind === 'tag' && <i class="codicon codicon-tag" />}
                            {pill.label && <span class="wg-tl-pill-text">{pill.label}</span>}
                          </span>
                        ))}
                      </div>
                    )}

                    <div
                      class="wg-tl-hover-actions"
                      onMouseEnter={clearHoverTip}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        class="wg-tl-action-btn"
                        title="打开更改"
                        onClick={() =>
                          postMessage({ type: 'timelineOpenCommitDiff', hash: commit.hash })
                        }
                      >
                        <IconCommitDiff />
                      </button>
                      <button
                        class="wg-tl-action-btn"
                        title="在 Git 日志中定位"
                        onClick={() =>
                          postMessage({ type: 'timelineOpenInGitLog', hash: commit.hash })
                        }
                      >
                        <IconExpandLog />
                      </button>
                    </div>
                  </div>
                );
              })}

              {timeline.hasMore && (
                <div class="wg-tl-more">
                  <button
                    class="wg-tl-more-btn"
                    disabled={timeline.loadingMore}
                    onClick={() => postMessage({ type: 'timelineLoadMore' })}
                  >
                    {timeline.loadingMore ? '正在加载更多...' : '加载更多提交'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {hoverTip && (
        <div
          class={`wg-tl-hover-card${hoverTip.placeAbove ? ' above' : ''}`}
          style={{ top: `${hoverTip.top}px` }}
        >
          <div class="wg-tl-hover-meta">
            <span class="wg-tl-hover-hash">{hoverTip.commit.shortHash}</span>
            <span class="wg-tl-hover-author">{hoverTip.commit.author}</span>
            <span class="wg-tl-hover-time">{hoverTip.commit.relativeTime}</span>
          </div>
          <div class="wg-tl-hover-subject">{hoverTip.commit.subject || '(无提交说明)'}</div>
          {hoverTip.commit.refs.length > 0 && (
            <div class="wg-tl-hover-refs">
              {hoverTip.commit.refs.map((r) => (
                <span
                  key={`${r.type}:${r.name}`}
                  class={`wg-tl-pill ${
                    r.type === 'tag'
                      ? 'tag'
                      : r.type === 'remote'
                        ? 'remote-base'
                        : r.isCurrent
                          ? 'local current'
                          : 'local'
                  } full`}
                >
                  {r.type === 'remote' && <i class="codicon codicon-cloud" />}
                  {r.type === 'tag' && <i class="codicon codicon-tag" />}
                  {(r.type === 'local' || r.type === 'head') &&
                    (r.isCurrent ? <IconHeadDot /> : <IconSlateBranch size={10} />)}
                  <span>{r.name}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
