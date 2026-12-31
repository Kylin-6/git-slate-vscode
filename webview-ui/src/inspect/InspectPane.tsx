import { tr } from '../../../src/shared/i18n';
import { References } from '../common/References';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type {
  CommitWebviewMessage,
  FileHistoryItem,
  InspectSidebarState,
} from '../../../src/shared/protocol';
import { FileIcon } from '../common/fileIcons';

interface ContextMenuItem {
  label: string;
  action: () => void;
}

interface InspectPaneProps {
  inspect: InspectSidebarState;
  busy: boolean;
  postMessage: (msg: CommitWebviewMessage) => void;
  onOpenMenu: (e: MouseEvent, items: Array<ContextMenuItem | 'sep'>) => void;
}

const AUTHOR_COLORS = [
  'var(--wg-dag-0)',
  'var(--wg-dag-1)',
  'var(--wg-dag-2)',
  'var(--wg-dag-3)',
  'var(--wg-dag-4)',
  'var(--wg-dag-5)',
  'var(--wg-dag-6)',
  'var(--wg-dag-7)',
];

type ChartRange = 20 | 50 | 'all';

function authorInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  return trimmed.slice(0, 1).toUpperCase();
}

function hashColorIndex(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0;
  }
  return h % AUTHOR_COLORS.length;
}

function formatShortDate(unixSeconds: number): string {
  if (!unixSeconds) return '';
  const d = new Date(unixSeconds * 1000);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}/${mm}/${dd}`;
}

function splitPath(filePath: string): { name: string; dir: string } {
  const idx = filePath.lastIndexOf('/');
  if (idx === -1) return { name: filePath, dir: '' };
  return { name: filePath.slice(idx + 1), dir: filePath.slice(0, idx) };
}

export function InspectPane({ inspect, busy, postMessage, onOpenMenu }: InspectPaneProps) {
  const [chartCollapsed, setChartCollapsed] = useState(false);
  const [lineHistCollapsed, setLineHistCollapsed] = useState(!inspect.lineHistoryRange);
  const [fileHistCollapsed, setFileHistCollapsed] = useState(false);
  const [bodyExpanded, setBodyExpanded] = useState(false);
  const [coFilesExpanded, setCoFilesExpanded] = useState(false);
  const [chartRange, setChartRange] = useState<ChartRange>(20);
  const [hoveredHash, setHoveredHash] = useState<string | null>(null);
  const [compareHashes, setCompareHashes] = useState<string[]>([]);
  const [expandedLineCommits, setExpandedLineCommits] = useState<Record<string, boolean>>({});
  const [historyFilter, setHistoryFilter] = useState('');
  const [showHistoryFilter, setShowHistoryFilter] = useState(false);

  const file = inspect.activeFile;
  const lineBlame = inspect.lineBlame;

  // Reset per-file UI states when switching to another file
  useEffect(() => {
    setCompareHashes([]);
    setHoveredHash(null);
    setBodyExpanded(false);
    setCoFilesExpanded(false);
    setExpandedLineCommits({});
    setHistoryFilter('');
    setShowHistoryFilter(false);
  }, [file?.repoRoot, file?.relPath]);

  // Reset body/co-files expansion when inspected commit changes
  const activeInspectHash =
    inspect.selectedCommitHash ??
    (lineBlame && !lineBlame.isUncommitted ? lineBlame.hash : null) ??
    inspect.fileHistory[0]?.hash ??
    null;

  useEffect(() => {
    setBodyExpanded(false);
  }, [activeInspectHash]);

  useEffect(() => {
    if (inspect.loadingLineHistory) setLineHistCollapsed(false);
  }, [inspect.loadingLineHistory]);

  const historyRange = inspect.lineHistoryRange;
  const historyMatches =
    historyRange && lineBlame &&
    historyRange.start === lineBlame.lineStart && historyRange.end === lineBlame.lineEnd;

  // Debounced auto-load of Line/Selection History while the section is expanded
  useEffect(() => {
    if (lineHistCollapsed || !file || !lineBlame || historyMatches || inspect.loadingLineHistory) return;
    const timer = window.setTimeout(() => {
      postMessage({
        type: 'inspectLoadLineHistory',
        startLine: lineBlame.lineStart,
        endLine: lineBlame.lineEnd,
      });
    }, historyRange ? 280 : 0);
    return () => window.clearTimeout(timer);
  }, [
    lineHistCollapsed,
    file?.fsPath,
    lineBlame?.lineStart,
    lineBlame?.lineEnd,
    historyMatches,
    inspect.loadingLineHistory,
  ]);

  const historyByHash = useMemo(() => {
    const map = new Map<string, FileHistoryItem>();
    for (const item of inspect.fileHistory) {
      map.set(item.hash, item);
    }
    return map;
  }, [inspect.fileHistory]);

  const activeHistoryIdx = useMemo(() => {
    if (!activeInspectHash) return -1;
    return inspect.fileHistory.findIndex((item) => item.hash === activeInspectHash);
  }, [inspect.fileHistory, activeInspectHash]);

  // Chronological (oldest -> newest) slice for bidirectional chart
  const chartItems = useMemo(() => {
    const sliced =
      chartRange === 'all' ? inspect.fileHistory : inspect.fileHistory.slice(0, chartRange);
    return [...sliced].reverse();
  }, [inspect.fileHistory, chartRange]);

  const chartStats = useMemo(() => {
    let maxMag = 1;
    let sumAdd = 0;
    let sumDel = 0;
    for (const item of chartItems) {
      sumAdd += item.additions;
      sumDel += item.deletions;
      if (item.additions > maxMag) maxMag = item.additions;
      if (item.deletions > maxMag) maxMag = item.deletions;
    }
    return { maxMag, sumAdd, sumDel };
  }, [chartItems]);

  const filteredHistory = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    if (!q) return inspect.fileHistory;
    return inspect.fileHistory.filter(
      (item) =>
        item.subject.toLowerCase().includes(q) ||
        item.author.toLowerCase().includes(q) ||
        item.shortHash.toLowerCase().includes(q) ||
        item.pathAtCommit.toLowerCase().includes(q),
    );
  }, [inspect.fileHistory, historyFilter]);

  const hoveredItem = hoveredHash ? historyByHash.get(hoveredHash) ?? null : null;

  const toggleCompareHash = (hash: string) => {
    setCompareHashes((prev) => {
      if (prev.includes(hash)) {
        return prev.filter((h) => h !== hash);
      }
      if (prev.length >= 2) {
        return [prev[1], hash];
      }
      return [...prev, hash];
    });
  };

  const orderedComparePair = useMemo(() => {
    if (compareHashes.length !== 2) return null;
    const [h1, h2] = compareHashes;
    const idx1 = inspect.fileHistory.findIndex((i) => i.hash === h1);
    const idx2 = inspect.fileHistory.findIndex((i) => i.hash === h2);
    // Higher index in git log (newest-first) means older commit
    if (idx1 !== -1 && idx2 !== -1) {
      return idx1 > idx2
        ? { older: h1, newer: h2, focusPath: historyByHash.get(h2)?.pathAtCommit }
        : { older: h2, newer: h1, focusPath: historyByHash.get(h1)?.pathAtCommit };
    }
    return { older: h1, newer: h2, focusPath: file?.relPath };
  }, [compareHashes, inspect.fileHistory, historyByHash, file?.relPath]);

  const openHistoryContextMenu = (e: MouseEvent, item: FileHistoryItem, indexInFull: number) => {
    if (!file) return;
    const prevCommit = inspect.fileHistory[indexInFull + 1];
    const items: Array<ContextMenuItem | 'sep'> = [
      {
        label: tr('查看此次提交差异 (聚焦此文件)'),
        action: () =>
          postMessage({
            type: 'inspectOpenCommitDiff',
            hash: item.hash,
            focusPath: item.pathAtCommit,
          }),
      },
      {
        label: tr('与当前工作区对比'),
        action: () =>
          postMessage({
            type: 'inspectCompareWithWorking',
            hash: item.hash,
            focusPath: file.relPath,
          }),
      },
    ];
    if (prevCommit) {
      items.push({
        label: tr('与上一版本对比 ({0})', prevCommit.shortHash),
        action: () =>
          postMessage({
            type: 'inspectCompareCommits',
            fromHash: prevCommit.hash,
            toHash: item.hash,
            focusPath: item.pathAtCommit,
          }),
      });
    }
    items.push(
      {
        label: compareHashes.includes(item.hash) ? tr('取消双版本对比标记') : tr('加入双版本对比 (Ctrl+单击)'),
        action: () => toggleCompareHash(item.hash),
      },
      'sep',
      {
        label: tr('打开该版本只读快照'),
        action: () =>
          postMessage({
            type: 'inspectOpenSnapshot',
            hash: item.hash,
            pathAtCommit: item.pathAtCommit,
          }),
      },
      {
        label: tr('恢复当前文件到此版本 ({0})...', item.shortHash),
        action: () =>
          postMessage({
            type: 'inspectRestoreFile',
            hash: item.hash,
            pathAtCommit: item.pathAtCommit,
            currentRelPath: file.relPath,
          }),
      },
      'sep',
      {
        label: tr('在三栏 Git 日志中定位'),
        action: () =>
          postMessage({
            type: 'inspectOpenInGitLog',
            hash: item.hash,
          }),
      },
      {
        label: tr('复制提交号 ({0})', item.shortHash),
        action: () => postMessage({ type: 'copyText', text: item.hash }),
      },
      {
        label: tr('复制提交说明'),
        action: () => postMessage({ type: 'copyText', text: item.subject }),
      },
    );
    onOpenMenu(e, items);
  };

  if (!file) {
    return (
      <div class="wg-inspect-empty">
        <i class="codicon codicon-telescope wg-inspect-empty-icon" />
        <div class="wg-inspect-empty-title">{tr('文件透视')}</div>
        <div class="wg-inspect-empty-desc">
          {tr('在编辑器中打开 Git 仓库内的任意文件，即可实时查看光标行溯源、代码归属、演变脉冲图与历史时光机。')}
        </div>
      </div>
    );
  }

  const showingManualSelection = Boolean(inspect.selectedCommitHash);
  const inspectedHistoryItem = activeInspectHash ? historyByHash.get(activeInspectHash) ?? null : null;
  const inspectedDetail =
    activeInspectHash && inspect.selectedCommitDetail?.hash === activeInspectHash
      ? inspect.selectedCommitDetail
      : null;

  const showUncommittedCard = !showingManualSelection && Boolean(lineBlame?.isUncommitted);
  const cardHash = showUncommittedCard ? null : activeInspectHash;
  const cardShortHash =
    inspectedDetail?.shortHash ??
    inspectedHistoryItem?.shortHash ??
    (!showUncommittedCard ? lineBlame?.shortHash : undefined) ??
    '';
  const cardAuthor =
    inspectedDetail?.author ??
    inspectedHistoryItem?.author ??
    (!showUncommittedCard ? lineBlame?.author : undefined) ??
    '';
  const cardRelTime =
    inspectedDetail?.relativeTime ??
    inspectedHistoryItem?.relativeTime ??
    (!showUncommittedCard ? lineBlame?.relativeTime : undefined) ??
    '';
  const cardExactTime =
    inspectedDetail?.exactTime ??
    inspectedHistoryItem?.exactTime ??
    (!showUncommittedCard ? lineBlame?.exactTime : undefined) ??
    '';
  const cardSubject =
    inspectedDetail?.subject ??
    inspectedHistoryItem?.subject ??
    (!showUncommittedCard ? lineBlame?.summary : undefined) ??
    '';
  const cardPathAtCommit = inspectedHistoryItem?.pathAtCommit ?? file.relPath;

  const canStepOlder = activeHistoryIdx >= 0 && activeHistoryIdx < inspect.fileHistory.length - 1;
  const canStepNewer = activeHistoryIdx > 0;

  const stepCommit = (delta: number) => {
    if (inspect.fileHistory.length === 0) return;
    const baseIdx = activeHistoryIdx === -1 ? 0 : activeHistoryIdx;
    const nextIdx = Math.max(0, Math.min(inspect.fileHistory.length - 1, baseIdx + delta));
    const target = inspect.fileHistory[nextIdx];
    if (target) {
      postMessage({ type: 'inspectSelectCommit', hash: target.hash });
    }
  };

  const formatRange = (start: number, end: number) => start === end ? `L${start}` : `L${start}–${end}`;
  const lineRangeLabel = lineBlame ? formatRange(lineBlame.lineStart, lineBlame.lineEnd) : '';
  // Keep the old line number with its preview until the new result arrives.
  const displayedRange = !lineHistCollapsed && historyRange ? historyRange : null;
  const historyLabel = displayedRange ? formatRange(displayedRange.start, displayedRange.end) : lineRangeLabel;
  const isSelection = displayedRange
    ? displayedRange.end > displayedRange.start
    : lineBlame && lineBlame.lineEnd > lineBlame.lineStart;

  return (
    <div class="wg-inspect-root">
      {/* File Context Header + Ownership Bar */}
      <div class="wg-inspect-file-head">
        <div class="wg-inspect-file-row">
          <FileIcon path={file.relPath} />
          <div class="wg-inspect-file-meta" title={file.relPath}>
            <span class="wg-inspect-file-name">
              {file.fileName}
              {file.isDirty && <span class="wg-inspect-dirty-dot" title={tr('有未保存更改')} />}
            </span>
            {file.dir && <span class="wg-inspect-file-dir">{file.dir}</span>}
          </div>
          <div class="wg-inspect-file-actions">
            <button
              class={`wg-icon-btn${inspect.pinned ? ' active' : ''}`}
              title={inspect.pinned ? tr('已锁定当前文件（点击恢复自动跟随）') : tr('锁定当前文件（切换编辑器不跟随）')}
              onClick={() => postMessage({ type: 'inspectTogglePin' })}
            >
              <i class={`codicon ${inspect.pinned ? 'codicon-pinned' : 'codicon-pin'}`} />
            </button>
            <button
              class="wg-icon-btn"
              title={tr('在三栏 Git 日志中筛选此文件完整历史')}
              onClick={() =>
                postMessage({ type: 'inspectOpenInGitLog', pathFilter: file.relPath })
              }
            >
              <i class="codicon codicon-git-commit" />
            </button>
            <button
              class="wg-icon-btn"
              title={tr('刷新文件透视')}
              disabled={busy || inspect.loadingHistory}
              onClick={() => postMessage({ type: 'inspectRefresh' })}
            >
              <i class="codicon codicon-refresh" />
            </button>
          </div>
        </div>

        {/* Code Ownership Bar (0 extra git cost, computed from BlameCache) */}
        {inspect.ownership && inspect.ownership.totalLines > 0 && (
          <div class="wg-ownership-wrap">
            <div class="wg-ownership-bar">
              {inspect.ownership.authors.map((a, idx) => (
                <div
                  key={a.isUncommitted ? '__uncommitted__' : a.name}
                  class={`wg-ownership-seg${a.isUncommitted ? ' uncommitted' : ''}`}
                  style={{
                    width: `${Math.max(1.5, a.percent)}%`,
                    backgroundColor: a.isUncommitted
                      ? undefined
                      : AUTHOR_COLORS[idx % AUTHOR_COLORS.length],
                  }}
                  title={tr('{0} · {1} 行 ({2}%)', a.name, a.lines, a.percent)}
                />
              ))}
            </div>
            <div class="wg-ownership-legend">
              <div class="wg-ownership-authors">
                {inspect.ownership.authors.slice(0, 3).map((a, idx) => (
                  <span
                    key={a.isUncommitted ? '__uncommitted__' : a.name}
                    class="wg-ownership-author"
                    title={tr('{0} · {1} 行 ({2}%)', a.name, a.lines, a.percent)}
                  >
                    <span
                      class={`wg-ownership-dot${a.isUncommitted ? ' uncommitted' : ''}`}
                      style={
                        a.isUncommitted
                          ? undefined
                          : { backgroundColor: AUTHOR_COLORS[idx % AUTHOR_COLORS.length] }
                      }
                    />
                    <span class="wg-ownership-name">{a.name}</span>
                    <span class="wg-ownership-pct">{Math.round(a.percent)}%</span>
                  </span>
                ))}
                {inspect.ownership.authors.length > 3 && (
                  <span
                    class="wg-ownership-more"
                    title={inspect.ownership.authors
                      .slice(3)
                      .map((a) => tr('{0}: {1} 行 ({2}%)', a.name, a.lines, a.percent))
                      .join('\n')}
                  >
                    +{inspect.ownership.authors.length - 3}
                  </span>
                )}
              </div>
              <span class="wg-ownership-total">
                {tr('{0} 行 · {1}{2} 提交', inspect.ownership.totalLines, inspect.fileHistory.length, inspect.hasMoreHistory ? '+' : '')}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Main Scrollable Body */}
      <div class="wg-inspect-scroll">
        {/* 1. Current Line / Selected Commit Inspector Card */}
        <div class="wg-inspect-card">
          <div class="wg-inspect-card-head">
            <div class="wg-inspect-card-title">
              <i
                class={`codicon ${showingManualSelection ? 'codicon-git-commit' : 'codicon-target'}`}
              />
              <span>{showingManualSelection ? tr('提交透视') : tr('当前行溯源')}</span>
              {!showingManualSelection && lineRangeLabel && (
                <span class="wg-inspect-line-badge">{lineRangeLabel}</span>
              )}
              {showingManualSelection && (
                <button
                  class="wg-inspect-reset-pill"
                  title={tr('恢复跟随当前编辑器光标行')}
                  onClick={() => postMessage({ type: 'inspectSelectCommit', hash: null })}
                >
                  {tr('回到当前行')}
                </button>
              )}
            </div>
            <div class="wg-inspect-nav">
              <button
                class="wg-icon-btn"
                title={tr('上一个更早的提交')}
                disabled={!canStepOlder}
                onClick={() => stepCommit(1)}
              >
                <i class="codicon codicon-chevron-left" />
              </button>
              <button
                class="wg-icon-btn"
                title={tr('下一个更新的提交')}
                disabled={!canStepNewer}
                onClick={() => stepCommit(-1)}
              >
                <i class="codicon codicon-chevron-right" />
              </button>
            </div>
          </div>

          {showUncommittedCard ? (
            <div class="wg-inspect-uncommitted">
              <div class="wg-inspect-uncommitted-text">
                <span class="wg-chip wg-chip-amber">{tr('未提交')}</span>
                <span>{tr('当前光标所在行在工作区中已修改，尚未提交。')}</span>
              </div>
              <button
                class="wg-mini-btn"
                onClick={() =>
                  postMessage({ type: 'openCombinedDiff', focusPath: file.relPath })
                }
              >
                <i class="codicon codicon-diff" />
                <span>{tr('查看工作区差异')}</span>
              </button>
            </div>
          ) : cardHash ? (
            <div class="wg-inspect-card-body">
              <div class="wg-inspect-meta-row">
                <span
                  class="wg-inspect-avatar"
                  style={{ backgroundColor: AUTHOR_COLORS[hashColorIndex(cardAuthor)] }}
                >
                  {authorInitial(cardAuthor)}
                </span>
                <span class="wg-inspect-author" title={cardAuthor}>
                  {cardAuthor}
                </span>
                <span class="wg-inspect-time" title={cardExactTime}>
                  {cardRelTime}
                </span>
                <button
                  class="wg-inspect-hash-chip"
                  title={tr('点击复制完整提交号 {0}', cardHash)}
                  onClick={() => postMessage({ type: 'copyText', text: cardHash })}
                >
                  {cardShortHash}
                </button>
              </div>

              <div class="wg-inspect-subject" title={cardSubject}>
                <References text={cardSubject} />
              </div>

              {inspectedHistoryItem && (
                <div class="wg-inspect-delta-strip">
                  <span class={`wg-inspect-status-pill wg-status-${inspectedHistoryItem.status}`}>
                    {inspectedHistoryItem.status}
                  </span>
                  <span class="wg-inspect-delta-label">{tr('本文件')}</span>
                  {inspectedHistoryItem.isBinary ? (
                    <span class="wg-file-dir">BIN</span>
                  ) : (
                    <>
                      <span class="wg-stat-add">+{inspectedHistoryItem.additions}</span>
                      <span class="wg-stat-del">-{inspectedHistoryItem.deletions}</span>
                    </>
                  )}
                  {inspectedHistoryItem.origPath && (
                    <span
                      class="wg-inspect-rename-tag"
                      title={tr('重命名自 {0}', inspectedHistoryItem.origPath)}
                    >
                      ← {splitPath(inspectedHistoryItem.origPath).name}
                    </span>
                  )}
                </div>
              )}

              {inspectedDetail?.body && (
                <div class="wg-inspect-body-wrap">
                  <div class={`wg-inspect-body-text${bodyExpanded ? ' expanded' : ''}`}>
                    <References text={inspectedDetail.body} />
                  </div>
                  {inspectedDetail.body.length > 90 && (
                    <button
                      class="wg-inspect-link-btn"
                      onClick={() => setBodyExpanded((v) => !v)}
                    >
                      {bodyExpanded ? tr('收起说明') : tr('展开完整说明')}
                    </button>
                  )}
                </div>
              )}

              {/* Time Machine Action Strip */}
              <div class="wg-inspect-action-strip">
                <button
                  class="wg-inspect-act-btn"
                  title={tr('在 GitSlate Diff 中查看此次提交并聚焦当前文件')}
                  onClick={() =>
                    postMessage({
                      type: 'inspectOpenCommitDiff',
                      hash: cardHash,
                      focusPath: cardPathAtCommit,
                    })
                  }
                >
                  <i class="codicon codicon-diff" />
                  <span>{tr('差异')}</span>
                </button>
                <button
                  class="wg-inspect-act-btn"
                  title={tr('对比此历史版本与当前工作区')}
                  onClick={() =>
                    postMessage({
                      type: 'inspectCompareWithWorking',
                      hash: cardHash,
                      focusPath: file.relPath,
                    })
                  }
                >
                  <i class="codicon codicon-git-compare" />
                  <span>{tr('比工作区')}</span>
                </button>
                <button
                  class="wg-inspect-act-btn"
                  title={tr('以只读编辑器打开该提交时的完整文件快照')}
                  onClick={() =>
                    postMessage({
                      type: 'inspectOpenSnapshot',
                      hash: cardHash,
                      pathAtCommit: cardPathAtCommit,
                    })
                  }
                >
                  <i class="codicon codicon-file-code" />
                  <span>{tr('快照')}</span>
                </button>
                <button
                  class="wg-inspect-act-btn"
                  title={tr('在三栏 Git 日志中定位此提交')}
                  onClick={() =>
                    postMessage({
                      type: 'inspectOpenInGitLog',
                      hash: cardHash,
                    })
                  }
                >
                  <i class="codicon codicon-git-commit" />
                  <span>{tr('日志')}</span>
                </button>
              </div>

              {/* Co-Changed Files Drawer */}
              <div class="wg-cofiles-box">
                <div
                  class="wg-cofiles-toggle"
                  onClick={() => setCoFilesExpanded((v) => !v)}
                >
                  <i
                    class={`codicon ${coFilesExpanded ? 'codicon-chevron-down' : 'codicon-chevron-right'}`}
                  />
                  <span>{tr('同次提交改动的文件')}</span>
                  {inspectedDetail && (
                    <span class="wg-cofiles-meta">
                      <span class="wg-stat-add">+{inspectedDetail.totalAdditions}</span>
                      <span class="wg-stat-del">-{inspectedDetail.totalDeletions}</span>
                      <span class="wg-count-badge">{inspectedDetail.files.length}</span>
                    </span>
                  )}
                </div>

                {coFilesExpanded && (
                  <div class="wg-cofiles-list">
                    {inspect.loadingDetail && !inspectedDetail ? (
                      <div class="wg-inspect-inline-hint">{tr('正在加载改动文件...')}</div>
                    ) : inspectedDetail ? (
                      inspectedDetail.files.map((cf) => {
                        const { name, dir } = splitPath(cf.path);
                        const isCurrent = cf.path === cardPathAtCommit || cf.path === file.relPath;
                        return (
                          <div
                            key={`co:${cf.path}`}
                            class={`wg-cofile-row${isCurrent ? ' current' : ''}`}
                            title={cf.origPath ? `${cf.origPath} → ${cf.path}` : cf.path}
                            onClick={() =>
                              postMessage({
                                type: 'inspectOpenCommitDiff',
                                hash: cardHash,
                                focusPath: cf.path,
                              })
                            }
                          >
                            <FileIcon path={cf.path} />
                            <div class="wg-file-main">
                              <span class="wg-file-name">{name}</span>
                              {dir && <span class="wg-file-dir">{dir}</span>}
                            </div>
                            <div class="wg-file-stats">
                              {cf.isBinary ? (
                                <span class="wg-file-dir">BIN</span>
                              ) : (
                                <>
                                  {cf.additions > 0 && (
                                    <span class="wg-stat-add">+{cf.additions}</span>
                                  )}
                                  {cf.deletions > 0 && (
                                    <span class="wg-stat-del">-{cf.deletions}</span>
                                  )}
                                </>
                              )}
                            </div>
                            <span class={`wg-file-status wg-status-${cf.status}`}>{cf.status}</span>
                          </div>
                        );
                      })
                    ) : (
                      <div class="wg-inspect-inline-hint">{tr('暂无提交详情')}</div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div class="wg-inspect-inline-hint">
              {inspect.loadingHistory ? tr('正在加载提交信息...') : tr('此文件尚无 Git 提交记录')}
            </div>
          )}
        </div>

        {/* 2. Bidirectional +/- Evolution Chart (Free GitSlate Signature Visualization) */}
        <div class="wg-section">
          <div class="wg-section-header" onClick={() => setChartCollapsed((v) => !v)}>
            <i
              class={`codicon ${chartCollapsed ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
            />
            <span class="wg-section-title">{tr('演变脉冲')}</span>
            <div class="wg-section-meta" onClick={(e) => e.stopPropagation()}>
              <div class="wg-range-pills">
                {([20, 50, 'all'] as ChartRange[]).map((r) => (
                  <button
                    key={String(r)}
                    class={`wg-range-pill${chartRange === r ? ' active' : ''}`}
                    title={tr('显示最近 {0} 次提交', r === 'all' ? tr('已加载全部') : r)}
                    onClick={() => setChartRange(r)}
                  >
                    {r === 'all' ? tr('全') : r}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {!chartCollapsed && (
            <div class="wg-chart-wrap">
              {chartItems.length === 0 ? (
                <div class="wg-inspect-inline-hint">
                  {inspect.loadingHistory ? tr('正在绘制演变图...') : tr('暂无文件历史记录')}
                </div>
              ) : (
                <>
                  <div
                    class="wg-chart-canvas"
                    onMouseLeave={() => setHoveredHash(null)}
                  >
                    <svg
                      class="wg-chart-svg"
                      viewBox="0 0 280 76"
                      preserveAspectRatio="none"
                    >
                      {/* Zero baseline */}
                      <line
                        x1="2"
                        y1="38"
                        x2="278"
                        y2="38"
                        class="wg-chart-axis"
                      />
                      {chartItems.map((item, idx) => {
                        const count = chartItems.length;
                        const padX = 4;
                        const plotW = 280 - padX * 2;
                        const slotW = plotW / Math.max(count, 1);
                        const barW = Math.max(2, Math.min(12, slotW * 0.68));
                        const cx = padX + idx * slotW + slotW / 2;
                        const x = cx - barW / 2;

                        const maxHalfH = 31;
                        const sqrtMax = Math.sqrt(chartStats.maxMag);
                        const addH =
                          item.additions > 0
                            ? Math.max(2.5, (Math.sqrt(item.additions) / sqrtMax) * maxHalfH)
                            : 0;
                        const delH =
                          item.deletions > 0
                            ? Math.max(2.5, (Math.sqrt(item.deletions) / sqrtMax) * maxHalfH)
                            : 0;

                        const isSelected = item.hash === activeInspectHash;
                        const isHovered = item.hash === hoveredHash;
                        const compareIdx = compareHashes.indexOf(item.hash);
                        const isCompared = compareIdx !== -1;

                        return (
                          <g
                            key={item.hash}
                            class="wg-chart-col"
                            onMouseEnter={() => setHoveredHash(item.hash)}
                            onClick={(e) => {
                              if (e.ctrlKey || e.metaKey) {
                                toggleCompareHash(item.hash);
                              } else {
                                postMessage({ type: 'inspectSelectCommit', hash: item.hash });
                              }
                            }}
                            onDblClick={() =>
                              postMessage({
                                type: 'inspectOpenCommitDiff',
                                hash: item.hash,
                                focusPath: item.pathAtCommit,
                              })
                            }
                          >
                            {/* Full-height hit & highlight slot */}
                            <rect
                              x={padX + idx * slotW}
                              y={2}
                              width={slotW}
                              height={72}
                              rx={2}
                              class={`wg-chart-slot${isSelected ? ' selected' : ''}${isCompared ? ' compared' : ''}${isHovered ? ' hovered' : ''}`}
                            />
                            {addH > 0 && (
                              <rect
                                x={x}
                                y={37.5 - addH}
                                width={barW}
                                height={addH}
                                rx={1}
                                class={`wg-chart-bar-add${isSelected || isHovered ? ' bright' : ''}`}
                              />
                            )}
                            {delH > 0 && (
                              <rect
                                x={x}
                                y={38.5}
                                width={barW}
                                height={delH}
                                rx={1}
                                class={`wg-chart-bar-del${isSelected || isHovered ? ' bright' : ''}`}
                              />
                            )}
                            {addH === 0 && delH === 0 && (
                              <circle
                                cx={cx}
                                cy={38}
                                r={Math.min(3, Math.max(1.8, barW / 2))}
                                class="wg-chart-dot-neutral"
                              />
                            )}
                            {isCompared && (
                              <circle
                                cx={cx}
                                cy={5}
                                r={2.2}
                                class="wg-chart-compare-marker"
                              />
                            )}
                          </g>
                        );
                      })}
                    </svg>
                  </div>

                  {/* Time bounds + Net delta */}
                  <div class="wg-chart-axis-labels">
                    <span>{formatShortDate(chartItems[0].timestamp)}</span>
                    <span class="wg-chart-net">
                      <span class="wg-stat-add">+{chartStats.sumAdd}</span>
                      <span class="wg-stat-del">-{chartStats.sumDel}</span>
                    </span>
                    <span>{formatShortDate(chartItems[chartItems.length - 1].timestamp)}</span>
                  </div>

                  {/* Live Hover / Hint Readout */}
                  <div class="wg-chart-readout">
                    {hoveredItem ? (
                      <>
                        <span class="wg-chart-readout-hash">{hoveredItem.shortHash}</span>
                        <span class="wg-chart-readout-subj">{hoveredItem.subject}</span>
                        <span class="wg-chart-readout-stat">
                          {hoveredItem.isBinary ? (
                            'BIN'
                          ) : (
                            <>
                              <span class="wg-stat-add">+{hoveredItem.additions}</span>
                              <span class="wg-stat-del">-{hoveredItem.deletions}</span>
                            </>
                          )}
                        </span>
                      </>
                    ) : (
                      <span class="wg-chart-hint">
                        {tr('单击定位 · 双击看差异 · Ctrl+单击选两版本对比')}
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Two-Version Compare Action Bar */}
        {compareHashes.length > 0 && (
          <div class="wg-compare-bar">
            {orderedComparePair ? (
              <>
                <span class="wg-compare-label">
                  <i class="codicon codicon-git-compare" />
                  <span>
                    {orderedComparePair.older.slice(0, 7)} ↔ {orderedComparePair.newer.slice(0, 7)}
                  </span>
                </span>
                <div class="wg-compare-btns">
                  <button
                    class="wg-mini-btn primary"
                    onClick={() =>
                      postMessage({
                        type: 'inspectCompareCommits',
                        fromHash: orderedComparePair.older,
                        toHash: orderedComparePair.newer,
                        focusPath: orderedComparePair.focusPath ?? file.relPath,
                      })
                    }
                  >
                    {tr('对比差异')}
                  </button>
                  <button
                    class="wg-icon-btn"
                    title={tr('清除对比选择')}
                    onClick={() => setCompareHashes([])}
                  >
                    <i class="codicon codicon-close" />
                  </button>
                </div>
              </>
            ) : (
              <>
                <span class="wg-compare-label">
                  <i class="codicon codicon-git-compare" />
                  <span>{tr('已选 {0}，再 Ctrl+单击另一版本即可对比', compareHashes[0].slice(0, 7))}</span>
                </span>
                <button
                  class="wg-icon-btn"
                  title={tr('取消')}
                  onClick={() => setCompareHashes([])}
                >
                  <i class="codicon codicon-close" />
                </button>
              </>
            )}
          </div>
        )}

        {/* 3. Line / Selection Evolution History (git log -L) */}
        <div class="wg-section">
          <div
            class="wg-section-header"
            onClick={() => setLineHistCollapsed((v) => !v)}
          >
            <i
              class={`codicon ${lineHistCollapsed ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
            />
            <span class="wg-section-title">
              {isSelection ? tr('选区演变') : tr('行历史')}
            </span>
            <div class="wg-section-meta" onClick={(e) => e.stopPropagation()}>
              {!lineHistCollapsed && inspect.loadingLineHistory && historyRange && (
                <span class="wg-lh-updating">{tr('更新中')}</span>
              )}
              {historyLabel && <span class="wg-inspect-line-badge">{historyLabel}</span>}
              {!lineHistCollapsed && (
                <button
                  class="wg-icon-btn wg-lh-refresh"
                  title={tr('重新追踪当前行/选区历史')}
                  disabled={inspect.loadingLineHistory || !lineBlame}
                  onClick={() =>
                    lineBlame &&
                    postMessage({
                      type: 'inspectLoadLineHistory',
                      startLine: lineBlame.lineStart,
                      endLine: lineBlame.lineEnd,
                    })
                  }
                >
                  <i class="codicon codicon-refresh" />
                </button>
              )}
            </div>
          </div>

          {!lineHistCollapsed && (
            <div class="wg-line-hist-body" aria-busy={inspect.loadingLineHistory}>
              {!historyRange ? (
                <div class="wg-inspect-inline-hint">
                  {lineBlame || inspect.loadingLineHistory ? tr('正在追踪历史…') : tr('在编辑器中选择要追踪的行')}
                </div>
              ) : inspect.lineHistoryError ? (
                <div class="wg-inspect-inline-hint">{inspect.lineHistoryError}</div>
              ) : inspect.lineHistory.length === 0 ? (
                <div class="wg-inspect-inline-hint">
                  {tr('{0} 暂无提交记录', historyLabel)}
                </div>
              ) : (
                inspect.lineHistory.map((entry, idx) => {
                  const isOpen =
                    expandedLineCommits[entry.hash] ?? idx === 0;
                  return (
                    <div key={`lh:${entry.hash}`} class="wg-lh-item">
                      <div
                        class="wg-lh-row"
                        title={`${entry.shortHash} · ${entry.author} · ${entry.exactTime}\n${entry.subject}`}
                        onClick={() =>
                          setExpandedLineCommits((prev) => ({
                            ...prev,
                            [entry.hash]: !isOpen,
                          }))
                        }
                      >
                        <i
                          class={`codicon ${isOpen ? 'codicon-chevron-down' : 'codicon-chevron-right'}`}
                        />
                        <div class="wg-lh-main">
                          <div class="wg-lh-subj"><References text={entry.subject} /></div>
                          <div class="wg-lh-sub">
                            <span class="wg-lh-hash">{entry.shortHash}</span>
                            <span class="wg-fh-author">{entry.author}</span>
                            <span class="wg-fh-time">{entry.relativeTime}</span>
                          </div>
                        </div>
                        <button
                          class="wg-icon-btn wg-lh-diff-btn"
                          title={tr('查看此次提交差异')}
                          onClick={(e) => {
                            e.stopPropagation();
                            postMessage({
                              type: 'inspectOpenCommitDiff',
                              hash: entry.hash,
                              focusPath: file.relPath,
                            });
                          }}
                        >
                          <i class="codicon codicon-diff" />
                        </button>
                      </div>
                      {isOpen && entry.diffLines.length > 0 && (
                        <div class="wg-lh-diff">
                          {entry.diffLines.map((dl, li) => dl.type === 'hunk' ? (
                            li > 0 && <div key={li} class="wg-lh-gap" />
                          ) : (
                            <div key={li} class={`wg-lh-diff-line ${dl.type}`}>
                              <span aria-hidden="true">{dl.text[0]}</span>
                              <span>{dl.text.slice(1)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* 4. File History List (with per-file +N -M & Time Machine actions) */}
        <div class="wg-section">
          <div class="wg-section-header" onClick={() => setFileHistCollapsed((v) => !v)}>
            <i
              class={`codicon ${fileHistCollapsed ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
            />
            <span class="wg-section-title">{tr('文件历史')}</span>
            <div class="wg-section-meta" onClick={(e) => e.stopPropagation()}>
              <button
                class={`wg-icon-btn${showHistoryFilter ? ' active' : ''}`}
                title={tr('筛选文件历史')}
                onClick={() => {
                  setShowHistoryFilter((v) => !v);
                  if (showHistoryFilter) setHistoryFilter('');
                }}
              >
                <i class="codicon codicon-search" />
              </button>
              <span class="wg-count-badge">
                {inspect.fileHistory.length}
                {inspect.hasMoreHistory ? '+' : ''}
              </span>
            </div>
          </div>

          {!fileHistCollapsed && (
            <div class="wg-fh-body">
              {showHistoryFilter && (
                <div class="wg-branch-search-wrap">
                  <i class="codicon codicon-search" />
                  <input
                    type="text"
                    class="wg-branch-search"
                    placeholder={tr('按说明、作者或提交号筛选...')}
                    value={historyFilter}
                    onInput={(e) =>
                      setHistoryFilter((e.currentTarget as HTMLInputElement).value)
                    }
                  />
                  {historyFilter && (
                    <button
                      class="wg-input-clear"
                      title={tr('清除')}
                      onClick={() => setHistoryFilter('')}
                    >
                      <i class="codicon codicon-close" />
                    </button>
                  )}
                </div>
              )}

              {inspect.loadingHistory && inspect.fileHistory.length === 0 ? (
                <div class="wg-inspect-inline-hint">{tr('正在加载文件历史...')}</div>
              ) : filteredHistory.length === 0 ? (
                <div class="wg-inspect-inline-hint">
                  {historyFilter ? tr('没有匹配的提交记录') : tr('此文件暂无提交历史')}
                </div>
              ) : (
                <>
                  {filteredHistory.map((item) => {
                    const fullIdx = inspect.fileHistory.findIndex((c) => c.hash === item.hash);
                    const isSelected = item.hash === activeInspectHash;
                    const compareIdx = compareHashes.indexOf(item.hash);
                    return (
                      <div
                        key={item.hash}
                        class={`wg-fh-row${isSelected ? ' selected' : ''}${compareIdx !== -1 ? ' compared' : ''}`}
                        title={tr('{0} · {1} · {2}\n{3}{4}\n单击透视 · 双击看差异 · Ctrl+单击双版本对比', item.shortHash, item.author, item.exactTime, item.subject, item.origPath ? tr('\n重命名: {0} → {1}', item.origPath, item.pathAtCommit) : '')}
                        onClick={(e) => {
                          if (e.ctrlKey || e.metaKey) {
                            toggleCompareHash(item.hash);
                          } else {
                            postMessage({ type: 'inspectSelectCommit', hash: item.hash });
                          }
                        }}
                        onDblClick={() =>
                          postMessage({
                            type: 'inspectOpenCommitDiff',
                            hash: item.hash,
                            focusPath: item.pathAtCommit,
                          })
                        }
                        onContextMenu={(e) => openHistoryContextMenu(e, item, fullIdx)}
                      >
                        {compareIdx !== -1 ? (
                          <span class="wg-fh-cmp-badge">{compareIdx === 0 ? 'A' : 'B'}</span>
                        ) : (
                          <span class={`wg-fh-status wg-status-${item.status}`}>{item.status}</span>
                        )}

                        <div class="wg-fh-main">
                          <div class="wg-fh-line1">
                            <span class="wg-fh-subject"><References text={item.subject} /></span>
                            <span class="wg-fh-stats">
                              {item.isBinary ? (
                                <span class="wg-file-dir">BIN</span>
                              ) : (
                                <>
                                  {item.additions > 0 && (
                                    <span class="wg-stat-add">+{item.additions}</span>
                                  )}
                                  {item.deletions > 0 && (
                                    <span class="wg-stat-del">-{item.deletions}</span>
                                  )}
                                </>
                              )}
                            </span>
                          </div>
                          <div class="wg-fh-line2">
                            <span class="wg-fh-hash">{item.shortHash}</span>
                            <span class="wg-fh-author">{item.author}</span>
                            <span class="wg-fh-time">{item.relativeTime}</span>
                            {item.origPath && (
                              <span
                                class="wg-fh-rename"
                                title={tr('重命名自 {0}', item.origPath)}
                              >
                                ← {splitPath(item.origPath).name}
                              </span>
                            )}
                          </div>
                        </div>

                        <div
                          class="wg-fh-hover-actions"
                          onClick={(e) => e.stopPropagation()}
                          onDblClick={(e) => e.stopPropagation()}
                        >
                          <button
                            class="wg-icon-btn"
                            title={tr('查看此次提交差异')}
                            onClick={() =>
                              postMessage({
                                type: 'inspectOpenCommitDiff',
                                hash: item.hash,
                                focusPath: item.pathAtCommit,
                              })
                            }
                          >
                            <i class="codicon codicon-diff" />
                          </button>
                          <button
                            class="wg-icon-btn"
                            title={tr('与当前工作区对比')}
                            onClick={() =>
                              postMessage({
                                type: 'inspectCompareWithWorking',
                                hash: item.hash,
                                focusPath: file.relPath,
                              })
                            }
                          >
                            <i class="codicon codicon-git-compare" />
                          </button>
                          <button
                            class="wg-icon-btn"
                            title={tr('打开历史快照')}
                            onClick={() =>
                              postMessage({
                                type: 'inspectOpenSnapshot',
                                hash: item.hash,
                                pathAtCommit: item.pathAtCommit,
                              })
                            }
                          >
                            <i class="codicon codicon-file-code" />
                          </button>
                          <button
                            class="wg-icon-btn"
                            title={tr('更多时光机操作')}
                            onClick={(e) => openHistoryContextMenu(e, item, fullIdx)}
                          >
                            <i class="codicon codicon-ellipsis" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {inspect.hasMoreHistory && (
                    <div class="wg-fh-more-wrap">
                      <button
                        class="wg-mini-btn"
                        disabled={inspect.loadingMoreHistory}
                        onClick={() => postMessage({ type: 'inspectLoadMoreHistory' })}
                      >
                        {inspect.loadingMoreHistory ? tr('正在加载更多...') : tr('加载更多历史')}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
