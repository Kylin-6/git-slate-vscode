import { useEffect, useState } from 'preact/hooks';
import type { CommitWebviewMessage, ExtToCommitWebviewMessage, SidebarHunk, SplitFile } from '../../../src/shared/protocol';
import { getVsCodeApi } from '../common/vscodeApi';

const vscode = getVsCodeApi<CommitWebviewMessage>();
let sequence = 0;

export function FileHunks({ repoId, path, staged, updatedAt, busy, listId, split, beforeMove }: {
  listId?: string;
  split?: SplitFile;
  beforeMove: () => void;
  repoId: string;
  path: string;
  staged?: boolean;
  updatedAt: number;
  busy: boolean;
}) {
  const [hunks, setHunks] = useState<SidebarHunk[] | null>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const request = ++sequence;
    const receive = (e: MessageEvent<ExtToCommitWebviewMessage>) => {
      if (e.data.type !== 'hunks' || e.data.request !== request) return;
      setHunks(e.data.hunks);
      setError(e.data.error);
    };
    window.addEventListener('message', receive);
    vscode.postMessage({ type: 'readHunks', repoId, path, staged, request });
    return () => window.removeEventListener('message', receive);
  }, [path, repoId, staged, updatedAt]);

  if (!hunks?.length) return <div class="wg-empty-inline">{error ?? (hunks ? '无可单独操作的文本块' : '正在读取差异…')}</div>;
  const owners = new Map(split?.hunks.map((h) => [h.key, h.listId]));
  if (split && (owners.size !== hunks.length || hunks.some((h) => h.staged || !owners.has(h.key)))) {
    return <div class="wg-empty-inline">代码块已改变，请右键文件取消拆分后重新分配</div>;
  }
  const visible = split ? hunks.filter((h) => owners.get(h.key) === listId) : hunks;
  return (
    <div class="wg-side-hunks">
      {visible.map((h) => {
        const run = (action: Extract<CommitWebviewMessage, { type: 'hunk' }>['action']) =>
          vscode.postMessage({ type: 'hunk', repoId, path, staged: h.staged, id: h.id, action });
        return (
          <div class="wg-side-hunk" key={h.id}>
            <div class="wg-side-hunk-head">
              <span>{h.staged && '已暂存 · '}L{h.start}　{h.summary}</span>
              {listId && !h.staged && (
                <button class="wg-icon-btn" disabled={busy} title="移至变更列表…" onClick={() => {
                  beforeMove();
                  vscode.postMessage({ type: 'moveHunk', repoId, path, listId, id: h.id });
                }}>
                  <i class="codicon codicon-list-selection" />
                </button>
              )}
              {!split && <button class="wg-icon-btn" disabled={busy} title={h.staged ? '取消暂存此块' : '暂存此块'}
                onClick={() => run(h.staged ? 'unstage' : 'stage')}>
                <i class={`codicon ${h.staged ? 'codicon-remove' : 'codicon-add'}`} />
              </button>}
              <button class="wg-icon-btn" disabled={busy} title="导出此块补丁" onClick={() => run('export')}>
                <i class="codicon codicon-export" />
              </button>
              {!h.staged && !split && <>
                <button class="wg-icon-btn" disabled={busy} title="搁置此块" onClick={() => run('shelve')}>
                  <i class="codicon codicon-archive" />
                </button>
                <button class="wg-icon-btn" disabled={busy} title="丢弃此块" onClick={() => run('discard')}>
                  <i class="codicon codicon-discard" />
                </button>
              </>}
            </div>
            <button class="wg-side-hunk-code" title="打开合并差异" onClick={() =>
              vscode.postMessage({ type: 'openCombinedDiff', focusPath: path, stagedOnly: h.staged })}>
              {h.lines.map((line, i) =>
                <span class={line.startsWith('+') ? 'add' : 'del'} key={i}>{line}</span>)}
              {h.truncated && <span>… 打开完整差异</span>}
            </button>
          </div>
        );
      })}
    </div>
  );
}
