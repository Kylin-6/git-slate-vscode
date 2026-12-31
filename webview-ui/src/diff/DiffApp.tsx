import { tr } from '../../../src/shared/i18n';
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  CombinedDiffPayload,
  DiffFile,
  DiffHunk,
  DiffLayoutMode,
  DiffLine,
  DiffWebviewMessage,
  ExtToDiffWebviewMessage,
} from '../../../src/shared/protocol';
import { getVsCodeApi } from '../common/vscodeApi';
import { FileIcon } from '../common/fileIcons';
import { computeWordDiff } from '../../../src/shared/wordDiff';
import {
  highlightHunkLines,
  mergeSyntaxAndWordDiff,
  type SyntaxSpan,
} from './syntaxHighlight';

const vscode = getVsCodeApi<DiffWebviewMessage>();

type ViewScopeMode = 'single' | 'all';

interface PairedRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

const rowCache = new WeakMap<DiffHunk, PairedRow[]>();
const spanCache = new WeakMap<DiffHunk, { words: boolean; spans: Map<DiffLine, SyntaxSpan[]> }>();

function getPairedRows(hunk: DiffHunk): PairedRow[] {
  const cached = rowCache.get(hunk);
  if (cached) return cached;

  const pairedRows: PairedRow[] = [];
  const { lines } = hunk;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.type === 'context' || line.type === 'noNewline') {
      pairedRows.push({ left: line, right: line });
      i++;
      continue;
    }

    const deleted = i;
    while (lines[i]?.type === 'delete') i++;
    const added = i;
    while (lines[i]?.type === 'add') i++;
    const count = Math.max(added - deleted, i - added);
    for (let k = 0; k < count; k++) {
      const left = deleted + k < added ? lines[deleted + k] : null;
      const right = added + k < i ? lines[added + k] : null;
      pairedRows.push({ left, right });
    }
  }
  rowCache.set(hunk, pairedRows);
  return pairedRows;
}

// Highlight whole hunks to preserve multi-line syntax, but only once across layouts.
function getSpans(hunk: DiffHunk, filePath: string, words: boolean): Map<DiffLine, SyntaxSpan[]> {
  const cached = spanCache.get(hunk);
  if (cached?.words === words) return cached.spans;
  const spans = highlightHunkLines(hunk, filePath);
  if (words && hunk.lines.some((line) => line.type === 'delete')) {
    for (const { left, right } of getPairedRows(hunk)) {
      if (left && right && left !== right) {
        const wd = computeWordDiff(left.content, right.content);
        spans.set(left, mergeSyntaxAndWordDiff(spans.get(left), wd.oldSegments, 'wg-word-del'));
        spans.set(right, mergeSyntaxAndWordDiff(spans.get(right), wd.newSegments, 'wg-word-add'));
      }
    }
  }
  spanCache.set(hunk, { words, spans });
  return spans;
}

// Keep visited chunks mounted so wrapped lines retain their height and text selection.
const CHUNK_ROWS = 100;
function DiffChunk({ eager, rows, render }: {
  eager: boolean;
  rows: number;
  render: () => JSX.Element;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(eager);
  useLayoutEffect(() => {
    const el = ref.current;
    if (eager) {
      setVisible(true);
      return;
    }
    if (!el || visible) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
    }, { root: el.closest('.wg-diff-scroll'), rootMargin: '600px 0px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible, eager]);

  return visible || eager ? render() : (
    <div ref={ref} class="wg-chunk-placeholder" style={{ height: rows * 1.5 + 'em' }} />
  );
}

function PendingFile({ revision, index, rows }: { revision: number; index: number; rows: number }) {
  useLayoutEffect(() => {
    vscode.postMessage({ type: 'loadFile', revision, index });
  }, [revision, index]);
  return <div class="wg-chunk-placeholder" style={{ height: rows * 1.5 + 'em' }}>{tr('正在加载差异…')}</div>;
}

function renderSpans(spans: SyntaxSpan[] | null | undefined, fallback: string) {
  if (!spans || spans.length === 0) {
    return fallback || ' ';
  }
  return spans.map((span, idx) =>
    span.className ? (
      <span key={idx} class={span.className}>
        {span.text}
      </span>
    ) : (
      span.text
    ),
  );
}

function fileCardKey(file: DiffFile, idx: number): string {
  return `${file.staged ? 'S' : 'W'}:${file.path}:${idx}`;
}

const DEFAULT_TOC_WIDTH = 248;
const TOC_WIDTH_STORAGE_KEY = 'gitslate.diffTocWidth';

function readSavedTocWidth(): number {
  try {
    const raw = window.localStorage.getItem(TOC_WIDTH_STORAGE_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 160 && n <= 560) return n;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_TOC_WIDTH;
}

const narrowEditor = '(max-width: 619px)';

export function DiffApp() {
  const [payload, setPayload] = useState<CombinedDiffPayload | null>(null);
  const [display, setDisplay] = useState({ wrapLines: true, wordHighlight: true });
  const [layout, setLayout] = useState<DiffLayoutMode>('unified');
  const [viewScope, setViewScope] = useState<ViewScopeMode>('single');
  const [showToc, setShowToc] = useState(() => !window.matchMedia(narrowEditor).matches);
  useEffect(() => {
    const query = window.matchMedia(narrowEditor);
    const resize = () => setShowToc(!query.matches);
    query.addEventListener('change', resize);
    return () => query.removeEventListener('change', resize);
  }, []);
  const [tocWidth, setTocWidth] = useState<number>(readSavedTocWidth);
  const [resizingToc, setResizingToc] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [selectedByHunk, setSelectedByHunk] = useState<Record<string, number[]>>({});
  const lastClickedLineRef = useRef<Record<string, number>>({});
  const [toast, setToast] = useState<{ level: 'info' | 'error'; text: string } | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const tocItemRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const layoutInitialized = useRef(false);
  const appliedSyntaxVarsRef = useRef<string[]>([]);
  const payloadRef = useRef<CombinedDiffPayload | null>(null);
  const viewScopeRef = useRef<ViewScopeMode>('single');
  const activeKeyRef = useRef<string | null>(null);
  const activeIndexRef = useRef<number>(0);
  const scrollSpyRafRef = useRef<number | null>(null);
  const suppressScrollSpyUntilRef = useRef<number>(0);

  payloadRef.current = payload;
  viewScopeRef.current = viewScope;
  activeIndexRef.current = activeIndex;

  useEffect(
    () => () => {
      if (scrollSpyRafRef.current !== null) {
        cancelAnimationFrame(scrollSpyRafRef.current);
      }
    },
    [],
  );

  const syncActiveFileFromScroll = () => {
    scrollSpyRafRef.current = null;
    if (viewScopeRef.current !== 'all') return;
    if (performance.now() < suppressScrollSpyUntilRef.current) return;

    const container = scrollRef.current;
    const files = payloadRef.current?.files;
    if (!container || !files || files.length <= 1) return;

    let bestIdx = 0;
    if (container.scrollTop <= 4) {
      bestIdx = 0;
    } else if (container.scrollTop + container.clientHeight >= container.scrollHeight - 4) {
      bestIdx = files.length - 1;
    } else {
      const anchorY = container.getBoundingClientRect().top + 48;
      for (let i = 0; i < files.length; i++) {
        const el = cardRefs.current[i];
        if (!el) continue;
        if (el.getBoundingClientRect().top <= anchorY) {
          bestIdx = i;
        } else {
          break;
        }
      }
    }

    if (bestIdx !== activeIndexRef.current) {
      activeIndexRef.current = bestIdx;
      const targetFile = files[bestIdx];
      activeKeyRef.current = `${targetFile.staged ? 'S' : 'W'}:${targetFile.path}`;
      setActiveIndex(bestIdx);
      tocItemRefs.current[bestIdx]?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  };

  const handleDiffScroll = () => {
    if (viewScopeRef.current !== 'all') return;
    if (scrollSpyRafRef.current !== null) return;
    scrollSpyRafRef.current = requestAnimationFrame(syncActiveFileFromScroll);
  };

  const startTocResize = (e: MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = tocWidth;
    setResizingToc(true);

    const clampWidth = (raw: number) => {
      const maxW = Math.max(220, Math.min(540, Math.floor(window.innerWidth * 0.6)));
      return Math.max(160, Math.min(maxW, Math.round(raw)));
    };

    const onMove = (ev: MouseEvent) => {
      setTocWidth(clampWidth(startW + (ev.clientX - startX)));
    };

    const onUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setResizingToc(false);
      const finalW = clampWidth(startW + (ev.clientX - startX));
      setTocWidth(finalW);
      try {
        window.localStorage.setItem(TOC_WIDTH_STORAGE_KEY, String(finalW));
      } catch {
        // ignore storage errors
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const resetTocWidth = () => {
    setTocWidth(DEFAULT_TOC_WIDTH);
    try {
      window.localStorage.setItem(TOC_WIDTH_STORAGE_KEY, String(DEFAULT_TOC_WIDTH));
    } catch {
      // ignore storage errors
    }
  };

  const jumpToFileIndex = (idx: number, files: DiffFile[], scope: ViewScopeMode = viewScopeRef.current) => {
    if (files.length === 0) return;
    const clamped = Math.max(0, Math.min(idx, files.length - 1));
    const targetFile = files[clamped];
    activeKeyRef.current = `${targetFile.staged ? 'S' : 'W'}:${targetFile.path}`;
    setActiveIndex(clamped);

    requestAnimationFrame(() => {
      tocItemRefs.current[clamped]?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    });

    if (scope === 'single') {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0;
      }
      return;
    }

    // In 'all' mode, auto-expand if collapsed and snap instantaneously (no smooth slide)
    const key = fileCardKey(targetFile, clamped);
    setCollapsed((prev) => (prev[key] ? { ...prev, [key]: false } : prev));
    suppressScrollSpyUntilRef.current = performance.now() + 200;
    requestAnimationFrame(() => {
      const el = cardRefs.current[clamped];
      if (el) {
        el.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
    });
  };

  const jumpToPath = (targetPath: string, files: DiffFile[] | undefined = payloadRef.current?.files) => {
    if (!files || files.length === 0) return;
    const idx = files.findIndex((f) => f.path === targetPath);
    if (idx !== -1) {
      jumpToFileIndex(idx, files);
    }
  };

  const toggleLineSelection = (hunk: DiffHunk, lineIdx: number, shiftKey: boolean) => {
    const targetLine = hunk.lines[lineIdx];
    if (!targetLine || (targetLine.type !== 'add' && targetLine.type !== 'delete')) {
      return;
    }
    setSelectedByHunk((prev) => {
      const current = new Set(prev[hunk.id] ?? []);
      const anchor = lastClickedLineRef.current[hunk.id];
      if (shiftKey && anchor !== undefined) {
        const start = Math.min(anchor, lineIdx);
        const end = Math.max(anchor, lineIdx);
        for (let k = start; k <= end; k++) {
          const t = hunk.lines[k]?.type;
          if (t === 'add' || t === 'delete') {
            current.add(k);
          }
        }
      } else {
        if (current.has(lineIdx)) {
          current.delete(lineIdx);
        } else {
          current.add(lineIdx);
        }
      }
      lastClickedLineRef.current[hunk.id] = lineIdx;
      const arr = Array.from(current).sort((a, b) => a - b);
      if (arr.length === 0) {
        const copy = { ...prev };
        delete copy[hunk.id];
        return copy;
      }
      return { ...prev, [hunk.id]: arr };
    });
  };

  const clearHunkSelection = (hunkId: string) => {
    setSelectedByHunk((prev) => {
      if (!prev[hunkId]) return prev;
      const copy = { ...prev };
      delete copy[hunkId];
      return copy;
    });
  };

  useLayoutEffect(() => {
    const onMsg = (ev: MessageEvent<ExtToDiffWebviewMessage>) => {
      const msg = ev.data;
      if (msg.type === 'payload') {
        const nextPayload = msg.payload;
        cardRefs.current = {};
        tocItemRefs.current = {};
        setPayload(nextPayload);
        setSelectedByHunk({});
        lastClickedLineRef.current = {};
        if (!layoutInitialized.current) {
          setLayout(nextPayload.defaultLayout);
          if (nextPayload.defaultScope) {
            setViewScope(nextPayload.defaultScope);
            viewScopeRef.current = nextPayload.defaultScope;
          }
          layoutInitialized.current = true;
        }

        const previous = payloadRef.current;
        const sameDiff = previous?.repoRoot === nextPayload.repoRoot &&
          previous.mode === nextPayload.mode &&
          previous.commitHash === nextPayload.commitHash &&
          previous.compareToHash === nextPayload.compareToHash;
        let keepScroll = false;
        let nextIdx = 0;
        if (nextPayload.focusPath) {
          const found = nextPayload.files.findIndex((f) => f.path === nextPayload.focusPath);
          if (found !== -1) nextIdx = found;
        } else if (sameDiff && activeKeyRef.current) {
          const found = nextPayload.files.findIndex(
            (f) => `${f.staged ? 'S' : 'W'}:${f.path}` === activeKeyRef.current,
          );
          if (found !== -1) {
            nextIdx = found;
            keepScroll = true;
          }
        }

        if (nextPayload.files.length > 0) {
          const target = nextPayload.files[nextIdx];
          activeKeyRef.current = `${target.staged ? 'S' : 'W'}:${target.path}`;
        } else {
          activeKeyRef.current = null;
        }
        setActiveIndex(nextIdx);

        if (nextPayload.focusPath && nextPayload.files.length) {
          jumpToFileIndex(nextIdx, nextPayload.files);
        } else if (!keepScroll && scrollRef.current) {
          scrollRef.current.scrollTop = 0;
        }
      } else if (msg.type === 'file') {
        setPayload((prev) => {
          if (prev?.files[msg.index]?.deferred?.revision !== msg.revision) return prev;
          const files = prev.files.slice();
          files[msg.index] = msg.file;
          return { ...prev, files };
        });
      } else if (msg.type === 'diffDisplay') {
        setDisplay(msg);
      } else if (msg.type === 'syntaxTheme') {
        const rootStyle = document.documentElement.style;
        for (const prevKey of appliedSyntaxVarsRef.current) {
          rootStyle.removeProperty(prevKey);
        }
        const nextKeys: string[] = [];
        for (const [k, v] of Object.entries(msg.vars)) {
          rootStyle.setProperty(k, v);
          nextKeys.push(k);
        }
        appliedSyntaxVarsRef.current = nextKeys;
      } else if (msg.type === 'focusFile') {
        jumpToPath(msg.path);
      } else if (msg.type === 'toast') {
        setToast({ level: msg.level, text: msg.text });
        setTimeout(() => setToast(null), 3200);
      }
    };
    window.addEventListener('message', onMsg);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', onMsg);
  }, []);

  // Keyboard shortcuts for instant prev/next file switching: [ / ] or Alt+Up / Alt+Down
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const files = payloadRef.current?.files;
      if (!files || files.length <= 1) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if ((e.altKey && e.key === 'ArrowUp') || (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '[')) {
        e.preventDefault();
        setActiveIndex((curr) => {
          const next = Math.max(0, curr - 1);
          jumpToFileIndex(next, files);
          return next;
        });
      } else if (
        (e.altKey && e.key === 'ArrowDown') ||
        (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === ']')
      ) {
        e.preventDefault();
        setActiveIndex((curr) => {
          const next = Math.min(files.length - 1, curr + 1);
          jumpToFileIndex(next, files);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const allCollapsed = useMemo(() => {
    if (!payload || payload.files.length === 0) return false;
    return payload.files.every((f, idx) => Boolean(collapsed[fileCardKey(f, idx)]));
  }, [payload, collapsed]);

  const toggleAllFiles = () => {
    if (!payload) return;
    const nextVal = !allCollapsed;
    const next: Record<string, boolean> = {};
    payload.files.forEach((f, idx) => {
      next[fileCardKey(f, idx)] = nextVal;
    });
    setCollapsed(next);
  };

  const switchViewScope = (nextScope: ViewScopeMode) => {
    setViewScope(nextScope);
    if (!payload || payload.files.length === 0) return;
    if (nextScope === 'single') {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0;
      }
    } else {
      suppressScrollSpyUntilRef.current = performance.now() + 200;
      requestAnimationFrame(() => {
        cardRefs.current[activeIndex]?.scrollIntoView({ behavior: 'auto', block: 'start' });
      });
    }
  };

  const openLine = (filePath: string, line: number | null) => {
    if (!line) return;
    vscode.postMessage({ type: 'openFileAtLine', path: filePath, line });
  };

  const renderUnifiedHunk = (
    file: DiffFile, hunk: DiffHunk, canSelectLines: boolean, start: number, selectedSet?: Set<number>,
  ) => {
    const spans = getSpans(hunk, file.path, display.wordHighlight);

    return (
      <table class="wg-code-table">
        <tbody>
          {hunk.lines.slice(start, start + CHUNK_ROWS).map((line, offset) => {
            const idx = start + offset;
            const isChangeLine = line.type === 'add' || line.type === 'delete';
            const isSelected = Boolean(isChangeLine && selectedSet?.has(idx));
            const rowClass = `${
              line.type === 'add'
                ? 'wg-row-add'
                : line.type === 'delete'
                  ? 'wg-row-delete'
                  : ''
            }${isSelected ? ' wg-row-selected' : ''}`;
            const sign = line.type === 'add' ? '+' : line.type === 'delete' ? '-' : ' ';
            const jumpLine = line.newLine ?? line.oldLine;

            return (
              <tr key={idx} class={rowClass}>
                <td
                  class="wg-ln"
                  title={tr('双击跳转到源文件对应行')}
                  onDblClick={() => openLine(file.path, jumpLine)}
                >
                  {line.oldLine ?? ''}
                </td>
                <td
                  class="wg-ln"
                  title={tr('双击跳转到源文件对应行')}
                  onDblClick={() => openLine(file.path, jumpLine)}
                >
                  {line.newLine ?? ''}
                </td>
                <td
                  class={`wg-sign ${canSelectLines && isChangeLine ? 'selectable' : ''}`}
                  title={
                    canSelectLines && isChangeLine
                      ? tr('点击选中此行（支持 Shift 连续多选）以进行单行暂存/丢弃')
                      : undefined
                  }
                  onClick={(e) => {
                    if (canSelectLines && isChangeLine) {
                      toggleLineSelection(hunk, idx, e.shiftKey);
                    }
                  }}
                >
                  {canSelectLines && isChangeLine && isSelected ? '✓' : sign}
                </td>
                <td class="wg-code">{renderSpans(spans.get(line), line.content)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  };

  const renderSplitHunk = (file: DiffFile, hunk: DiffHunk, start: number) => {
    const spans = getSpans(hunk, file.path, display.wordHighlight);
    return (
      <table class="wg-code-table">
        <tbody>
          {getPairedRows(hunk).slice(start, start + CHUNK_ROWS).map((row, idx) => {
            const leftClass = !row.left
              ? 'wg-row-empty'
              : row.left.type === 'delete'
                ? 'wg-row-delete'
                : '';
            const rightClass = !row.right
              ? 'wg-row-empty'
              : row.right.type === 'add'
                ? 'wg-row-add'
                : '';

            return (
              <tr key={idx}>
                <td
                  class={`wg-ln ${leftClass}`}
                  onDblClick={() => openLine(file.path, row.left?.oldLine ?? null)}
                >
                  {row.left?.oldLine ?? ''}
                </td>
                <td class={`wg-code ${leftClass}`}>
                  {row.left ? renderSpans(spans.get(row.left), row.left.content) : ''}
                </td>
                <td
                  class={`wg-ln wg-split-sep ${rightClass}`}
                  onDblClick={() => openLine(file.path, row.right?.newLine ?? null)}
                >
                  {row.right?.newLine ?? ''}
                </td>
                <td class={`wg-code ${rightClass}`}>
                  {row.right ? renderSpans(spans.get(row.right), row.right.content) : ''}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  };

  const renderHunk = (file: DiffFile, hunk: DiffHunk, canSelect: boolean, eager: boolean) => {
    const selected = selectedByHunk[hunk.id];
    const selectedSet = selected ? new Set(selected) : undefined;
    const count = layout === 'split'
      ? getPairedRows(hunk).length
      : hunk.lines.length;
    return Array.from({ length: Math.ceil(count / CHUNK_ROWS) }, (_, i) => {
      const start = i * CHUNK_ROWS;
      return (
        <DiffChunk
          key={start}
          eager={eager && start === 0}
          rows={Math.min(CHUNK_ROWS, count - start)}
          render={() => layout === 'split'
            ? renderSplitHunk(file, hunk, start)
            : renderUnifiedHunk(file, hunk, canSelect, start, selectedSet)}
        />
      );
    });
  };

  const renderFileCard = (file: DiffFile, idx: number, isSingleMode: boolean) => {
    const key = fileCardKey(file, idx);
    const isClosed = !isSingleMode && Boolean(collapsed[key]);
    const isWorkingMode = payload!.mode !== 'commit' && payload!.mode !== 'range';

    return (
      <div
        key={key}
        class={`wg-diff-card ${!isSingleMode && activeIndex === idx ? 'focused' : ''}`}
        ref={(el) => {
          cardRefs.current[idx] = el;
        }}
      >
        <div
          class="wg-diff-file-header"
          onClick={() => {
            if (!isSingleMode) {
              setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
            }
          }}
        >
          {!isSingleMode && (
            <i
              class={`codicon ${isClosed ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
            />
          )}
          <FileIcon path={file.path} />
          <span class="wg-diff-file-path" title={file.path}>
            {file.origPath ? `${file.origPath} → ${file.path}` : file.path}
          </span>
          {isWorkingMode && (
            <span class={`wg-diff-tag ${file.staged ? 'staged' : ''}`}>
              {file.isUntracked ? tr('未跟踪') : file.staged ? tr('已暂存') : tr('工作区')}
            </span>
          )}
          {file.additions > 0 && <span class="wg-stat-add">+{file.additions}</span>}
          {file.deletions > 0 && <span class="wg-stat-del">-{file.deletions}</span>}
          <div class="wg-diff-actions" onClick={(e) => e.stopPropagation()}>
            <button
              class="wg-mini-btn"
              title={tr('在编辑器中打开')}
              onClick={() => openLine(file.path, 1)}
            >
              {tr('打开文件')}
            </button>
            {isWorkingMode && (
              <>
                <button
                  class="wg-mini-btn"
                  onClick={() =>
                    vscode.postMessage({
                      type: 'stageFile',
                      filePath: file.path,
                      staged: file.staged,
                    })
                  }
                >
                  {file.staged ? tr('取消暂存') : tr('暂存')}
                </button>
                {!file.staged && (
                  <button
                    class="wg-mini-btn"
                    onClick={() =>
                      vscode.postMessage({
                        type: 'discardFile',
                        filePath: file.path,
                        isUntracked: file.isUntracked,
                      })
                    }
                  >
                    {tr('丢弃')}
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {!isClosed && (
          <div>
            {file.isBinary ? (
              <div class="wg-fallback-banner">{tr('二进制文件，暂不显示文本差异。')}</div>
            ) : file.isTooLarge ? (
              <div class="wg-fallback-banner">
                {tr('文件改动过大{0}，已启用降级保护。点击右上角「打开文件」在编辑器中查看。', file.sizeKB ? ` (${file.sizeKB} KB)` : '')}
              </div>
            ) : file.deferred ? (
              <DiffChunk
                eager={isSingleMode || idx === activeIndex}
                rows={file.deferred.rows}
                render={() => <PendingFile index={idx} {...file.deferred!} />}
              />
            ) : file.hunks.length === 0 ? (
              <div class="wg-fallback-banner">{tr('无文本行差异（可能是模式变更或空文件）。')}</div>
            ) : (
              file.hunks.map((hunk, hunkIdx) => {
                const selectedIndices = selectedByHunk[hunk.id] ?? [];
                const canSelectLines = isWorkingMode && !file.isUntracked;
                return (
                  <div key={hunk.id}>
                    <div class="wg-hunk-header">
                      <span class="wg-hunk-text">{hunk.header}</span>
                      {canSelectLines && (
                        <div class="wg-diff-actions">
                          {selectedIndices.length > 0 ? (
                            <>
                              <button
                                class="wg-mini-btn active"
                                onClick={() =>
                                  vscode.postMessage({
                                    type: 'stageLines',
                                    filePath: file.path,
                                    hunkId: hunk.id,
                                    lineIndices: selectedIndices,
                                    staged: file.staged,
                                  })
                                }
                              >
                                {file.staged
                                  ? tr('取消暂存选中 ({0}行)', selectedIndices.length)
                                  : tr('暂存选中 ({0}行)', selectedIndices.length)}
                              </button>
                              {!file.staged && (
                                <button
                                  class="wg-mini-btn"
                                  onClick={() =>
                                    vscode.postMessage({
                                      type: 'discardLines',
                                      filePath: file.path,
                                      hunkId: hunk.id,
                                      lineIndices: selectedIndices,
                                      staged: file.staged,
                                    })
                                  }
                                >
                                  {tr('丢弃选中 ({0}行)', selectedIndices.length)}
                                </button>
                              )}
                              <button
                                class="wg-mini-btn"
                                onClick={() => clearHunkSelection(hunk.id)}
                              >
                                {tr('取消选择')}
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                class="wg-mini-btn"
                                onClick={() =>
                                  vscode.postMessage({
                                    type: 'stageHunk',
                                    filePath: file.path,
                                    hunkId: hunk.id,
                                    staged: file.staged,
                                  })
                                }
                              >
                                {file.staged ? tr('取消暂存此块') : tr('暂存此块')}
                              </button>
                              {!file.staged && (
                                <button
                                  class="wg-mini-btn"
                                  onClick={() =>
                                    vscode.postMessage({
                                      type: 'discardHunk',
                                      filePath: file.path,
                                      hunkId: hunk.id,
                                      staged: file.staged,
                                    })
                                  }
                                >
                                  {tr('丢弃此块')}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    <div class={display.wrapLines ? '' : 'wg-code-nowrap'}>
                      {renderHunk(file, hunk, canSelectLines, idx === activeIndex && hunkIdx === 0)}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    );
  };

  if (!payload) {
    return <div class="wg-diff-empty">{tr('正在加载合并差异...')}</div>;
  }

  const safeIndex =
    payload.files.length > 0 ? Math.max(0, Math.min(activeIndex, payload.files.length - 1)) : 0;
  const activeFile = payload.files[safeIndex];

  return (
    <div class={`wg-diff-root${resizingToc ? ' resizing-toc' : ''}`}>
      <div class="wg-diff-toolbar">
        <div class="wg-diff-title-wrap">
          <button
            class="wg-icon-btn"
            title={showToc ? tr('隐藏文件目录') : tr('显示文件目录')}
            onClick={() => setShowToc((v) => !v)}
          >
            <i
              class={`codicon ${showToc ? 'codicon-layout-sidebar-left' : 'codicon-layout-sidebar-left-off'}`}
            />
          </button>
          <span class="wg-diff-title">{payload.title}</span>
          <span class="wg-diff-subtitle">{payload.subtitle}</span>
          <span class="wg-stat-add">+{payload.totalAdditions}</span>
          <span class="wg-stat-del">-{payload.totalDeletions}</span>
        </div>

        <div class="wg-diff-toolbar-right">
          {viewScope === 'single' && payload.files.length > 1 && (
            <div class="wg-file-nav">
              <button
                class="wg-icon-btn"
                title={tr('上一个文件 ([)')}
                disabled={safeIndex <= 0}
                onClick={() => jumpToFileIndex(safeIndex - 1, payload.files)}
              >
                <i class="codicon codicon-chevron-left" />
              </button>
              <span class="wg-file-nav-pos">
                {safeIndex + 1} / {payload.files.length}
              </span>
              <button
                class="wg-icon-btn"
                title={tr('下一个文件 (])')}
                disabled={safeIndex >= payload.files.length - 1}
                onClick={() => jumpToFileIndex(safeIndex + 1, payload.files)}
              >
                <i class="codicon codicon-chevron-right" />
              </button>
            </div>
          )}
          <div class="wg-segmented" title={tr('单文件即时切换 / 全部文件连续视图')}>
            <button
              class={viewScope === 'single' ? 'active' : ''}
              onClick={() => switchViewScope('single')}
            >
              {tr('单文件')}
            </button>
            <button
              class={viewScope === 'all' ? 'active' : ''}
              onClick={() => switchViewScope('all')}
            >
              {tr('全部')}
            </button>
          </div>
          <div class="wg-segmented">
            <button
              class={layout === 'unified' ? 'active' : ''}
              onClick={() => setLayout('unified')}
            >
              {tr('统一视图')}
            </button>
            <button class={layout === 'split' ? 'active' : ''} onClick={() => setLayout('split')}>
              {tr('并排对比')}
            </button>
          </div>
          {viewScope === 'all' && (
            <button
              class="wg-icon-btn"
              title={allCollapsed ? tr('全部展开') : tr('全部折叠')}
              onClick={toggleAllFiles}
            >
              <i
                class={`codicon ${allCollapsed ? 'codicon-expand-all' : 'codicon-collapse-all'}`}
              />
            </button>
          )}
          <button
            class="wg-icon-btn"
            title={tr('刷新差异')}
            onClick={() => vscode.postMessage({ type: 'refresh' })}
          >
            <i class="codicon codicon-refresh" />
          </button>
        </div>
      </div>

      {payload.files.length === 0 ? (
        <div class="wg-diff-empty">{tr('当前没有可显示的差异内容')}</div>
      ) : (
        <div class="wg-diff-body">
          {showToc && (
            <>
              <div class="wg-diff-toc" style={{ width: tocWidth }}>
                {payload.files.map((file, idx) => {
                  const slash = file.path.lastIndexOf('/');
                  const fileName = slash === -1 ? file.path : file.path.slice(slash + 1);
                  const dirName = slash === -1 ? '' : file.path.slice(0, slash);
                  return (
                    <button
                      key={fileCardKey(file, idx)}
                      ref={(el) => {
                        tocItemRefs.current[idx] = el;
                      }}
                      class={`wg-toc-item ${safeIndex === idx ? 'active' : ''}`}
                      title={file.path}
                      onClick={() => {
                        jumpToFileIndex(idx, payload.files);
                        if (window.matchMedia(narrowEditor).matches) setShowToc(false);
                      }}
                    >
                      <FileIcon path={file.path} />
                      <div class="wg-toc-main">
                        <span class="wg-toc-path">{fileName}</span>
                        {dirName && <span class="wg-toc-dir">{dirName}</span>}
                      </div>
                      <span class="wg-toc-stats">
                        {file.additions > 0 && <span class="wg-stat-add">+{file.additions}</span>}
                        {file.deletions > 0 && <span class="wg-stat-del">-{file.deletions}</span>}
                      </span>
                      <span class={`wg-toc-status wg-status-${file.status}`}>{file.status}</span>
                    </button>
                  );
                })}
              </div>
              <div
                class={`wg-diff-resizer${resizingToc ? ' dragging' : ''}`}
                title={tr('拖动调整文件目录宽度（双击重置）')}
                onMouseDown={startTocResize}
                onDblClick={resetTocWidth}
              />
            </>
          )}

          <div
            ref={scrollRef}
            class={`wg-diff-scroll ${viewScope === 'single' ? 'wg-diff-single' : 'wg-diff-all'}`}
            onScroll={handleDiffScroll}
          >
            {viewScope === 'single'
              ? activeFile && renderFileCard(activeFile, safeIndex, true)
              : payload.files.map((file, idx) => renderFileCard(file, idx, false))}
          </div>
        </div>
      )}

      {toast && <div class={`wg-toast ${toast.level}`}>{toast.text}</div>}
    </div>
  );
}
