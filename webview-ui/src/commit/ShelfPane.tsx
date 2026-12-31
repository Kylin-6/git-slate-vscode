import { tr } from '../../../src/shared/i18n';
import { useEffect, useState } from 'preact/hooks';
import type { CommitWebviewMessage, ExtToCommitWebviewMessage, Shelf } from '../../../src/shared/protocol';
import { getVsCodeApi } from '../common/vscodeApi';

const vscode = getVsCodeApi<CommitWebviewMessage>();

export function ShelfPane({ repoId, busy, initiallyOpen }: { initiallyOpen: boolean; repoId: string; busy: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [shelves, setShelves] = useState<Shelf[]>();
  const refresh = () => vscode.postMessage({ type: 'readShelves', repoId });
  useEffect(() => {
    const receive = (e: MessageEvent<ExtToCommitWebviewMessage>) => {
      if (e.data.type !== 'shelves' || e.data.repoId !== repoId) return;
      setShelves(e.data.shelves);
      if (e.data.reveal) setOpen(true);
    };
    window.addEventListener('message', receive);
    if (initiallyOpen) refresh();
    return () => window.removeEventListener('message', receive);
  }, [repoId]);

  return (
    <div class="wg-section">
      <div class="wg-section-header" onClick={() => { if (!open) refresh(); setOpen(!open); }}>
        <i class={`codicon codicon-chevron-${open ? 'down' : 'right'}`} />
        <span class="wg-section-title">{tr('搁置架')}</span>
        <div class="wg-section-meta">
          <button class="wg-icon-btn" title={tr('刷新搁置架')}
            onClick={(e) => { e.stopPropagation(); setOpen(true); refresh(); }}>
            <i class="codicon codicon-refresh" />
          </button>
          {shelves && <span class="wg-count-badge">{shelves.length}</span>}
        </div>
      </div>
      {open && shelves?.length === 0 && <div class="wg-empty-inline">{tr('右键文件或展开代码块即可搁置')}</div>}
      {open && shelves?.map((item) => {
        const run = (action: Extract<CommitWebviewMessage, { type: 'shelf' }>['action']) =>
          vscode.postMessage({ type: 'shelf', repoId, ref: item.ref, action });
        return (
          <div key={item.ref} class="wg-worktree-row"
            title={tr('{0} · {1}\n单击查看搁置差异', item.name, new Date(item.timestamp).toLocaleString())}
            onClick={() => run('show')}>
            <i class="codicon codicon-archive" />
            <div class="wg-wt-info"><span class="wg-wt-name">{item.name}</span></div>
            <div class="wg-wt-actions" onClick={(e) => e.stopPropagation()}>
              <button class="wg-icon-btn" disabled={busy} title={tr('与当前工作区比较')} onClick={() => run('compare')}>
                <i class="codicon codicon-diff" />
              </button>
              <button class="wg-icon-btn" disabled={busy} title={tr('选择文件恢复…')} onClick={() => run('restore')}>
                <i class="codicon codicon-reply" />
              </button>
              <button class="wg-icon-btn" disabled={busy} title={tr('导出补丁…')} onClick={() => run('export')}>
                <i class="codicon codicon-export" />
              </button>
              <button class="wg-icon-btn" disabled={busy} title={tr('删除搁置副本…')} onClick={() => run('drop')}>
                <i class="codicon codicon-trash" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
