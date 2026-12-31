import { tr } from '../../../src/shared/i18n';
import { useEffect, useState } from 'preact/hooks';
import type { CommitWebviewMessage, ExtToCommitWebviewMessage, SubmoduleInfo } from '../../../src/shared/protocol';
import { getVsCodeApi } from '../common/vscodeApi';

const vscode = getVsCodeApi<CommitWebviewMessage>();

export function SubmodulesPane({ repoId, head, busy, initiallyOpen }: { initiallyOpen: boolean; repoId: string; head: string | null; busy: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [items, setItems] = useState<SubmoduleInfo[]>();
  const [error, setError] = useState<string>();
  const run = (action: 'list' | 'add' | 'manage', path?: string) =>
    vscode.postMessage({ type: 'submodules', repoId, action, path });

  useEffect(() => {
    const receive = (e: MessageEvent<ExtToCommitWebviewMessage>) => {
      if (e.data.type !== 'submodules' || e.data.repoId !== repoId) return;
      setItems(e.data.modules);
      setError(e.data.error);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [repoId]);
  useEffect(() => { if (open) run('list'); }, [open, head]);

  return (
    <div class="wg-section">
      <div class="wg-section-header" onClick={() => setOpen(!open)}>
        <i class={`codicon codicon-chevron-${open ? 'down' : 'right'}`} />
        <span class="wg-section-title">{tr('子模块')}</span>
        <div class="wg-section-meta" onClick={(e) => e.stopPropagation()}>
          {open && <button class="wg-icon-btn" title={tr('刷新子模块')} onClick={() => run('list')}>
            <i class="codicon codicon-refresh" />
          </button>}
          <button class="wg-icon-btn" disabled={busy} title={tr('添加子模块…')} onClick={() => run('add')}>
            <i class="codicon codicon-add" />
          </button>
          {items && <span class="wg-count-badge">{items.length}</span>}
        </div>
      </div>
      {open && !items?.length && <div class="wg-empty-inline">{error ?? (items ? tr('没有子模块') : tr('正在检查…'))}</div>}
      {open && items?.map((m) => {
        const status = m.conflicted ? tr('冲突') : !m.current ? tr('未初始化') : m.dirty ? tr('有改动') :
          m.current !== m.expected ? tr('版本偏离') : tr('已同步');
        return (
          <div key={m.path} class="wg-worktree-row"
            title={tr('{0}\n当前 {1} · 目标 {2}\n单击管理', m.path, m.current?.slice(0, 10) ?? tr('未初始化'), m.expected.slice(0, 10))}
            onClick={() => !busy && run('manage', m.path)}>
            <i class="codicon codicon-repo" />
            <div class="wg-wt-info"><span class="wg-wt-name">{m.path}</span></div>
            <span class={m.conflicted ? 'wg-stat-del' : status === tr('已同步') ? 'wg-stat-add' : 'wg-file-dir'}>{status}</span>
            <span class="wg-count-badge">{m.expected.slice(0, 7)}</span>
          </div>
        );
      })}
    </div>
  );
}
