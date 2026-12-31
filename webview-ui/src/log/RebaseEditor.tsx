import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { planError, rebaseActions, type RebasePlan, type RebaseStep, type RebaseAction } from '../../../src/shared/rebase';

const labels = { pick: '保留', reword: '改写说明', squash: '合并并保留说明', fixup: '合并并丢弃说明', drop: '删除' };

export function RebaseEditor({ plan, busy, close, apply }: {
  plan: RebasePlan;
  busy: boolean;
  close: () => void;
  apply: (steps: RebaseStep[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [steps, setSteps] = useState(plan.steps);
  const [preview, setPreview] = useState(false);
  const drag = useRef<number | null>(null);
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);

  const update = (index: number, patch: Partial<RebaseStep>) => {
    setSteps(steps.map((step, i) => i === index ? { ...step, ...patch } : step));
  };
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= steps.length) return;
    const copy = [...steps];
    copy.splice(to, 0, ...copy.splice(from, 1));
    setSteps(copy);
  };
  const error = planError(steps);
  const groups: Array<{ message: string; hashes: string[] }> = [];
  for (const step of steps) {
    if (step.action === 'drop') continue;
    const last = groups.at(-1);
    if (last && (step.action === 'fixup' || step.action === 'squash')) {
      last.hashes.push(step.hash.slice(0, 7));
      if (step.action === 'squash') last.message += '\n\n' + step.message;
    } else {
      groups.push({ message: step.message, hashes: [step.hash.slice(0, 7)] });
    }
  }
  const dropped = steps.filter((step) => step.action === 'drop');

  return (
    <dialog ref={dialog} class="wg-rebase" aria-label="交互式变基"
      onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}>
      <header>
        <strong><i class="codicon codicon-git-branch" /> {plan.branch} · {preview ? '变基预览' : '交互式变基'}</strong>
        <span>{steps.length} → {groups.length} 条提交</span>
        <button class="wg-icon-btn" disabled={busy} title="关闭" onClick={close}><i class="codicon codicon-close" /></button>
      </header>
      <div class="wg-rebase-hint">
        {preview ? '以下为预计的提交顺序和说明，实际结果取决于冲突处理。' :
          '从旧到新排列。拖动左侧手柄或点击箭头调整顺序。Squash 和 Fixup 合入上一条保留的提交。'}
      </div>
      {plan.published && <div class="wg-rebase-warning">范围包含远程分支已有的提交，改写后需与协作者协调。</div>}
      <div class="wg-rebase-list">
        {preview ? groups.map((group, i) => (
          <div key={i} class="wg-rebase-result">
            <code>{group.hashes.join(' + ')}</code><pre>{group.message}</pre>
          </div>
        )) : steps.map((step, i) => (
          <div key={step.hash} class={`wg-rebase-row ${step.action}`}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (drag.current !== null) move(drag.current, i);
              drag.current = null;
            }}>
            <i class="codicon codicon-gripper" draggable
              onDragStart={(event) => { drag.current = i; event.dataTransfer?.setData('text/plain', step.hash); }}
              onDragEnd={() => { drag.current = null; }} />
            <select value={step.action} aria-label="操作" onChange={(e) => update(i, {
              action: e.currentTarget.value as RebaseAction,
              message: plan.steps.find((s) => s.hash === step.hash)!.message,
            })}>
              {rebaseActions.map((action) => (
                <option value={action} key={action}>{action} · {labels[action]}</option>
              ))}
            </select>
            <code>{step.hash.slice(0, 7)}</code>
            {step.action === 'reword' ? (
              <textarea rows={3} aria-label="新提交说明" value={step.message}
                onInput={(e) => update(i, { message: e.currentTarget.value })} />
            ) : <span title={step.message}>{step.message.split('\n')[0]}</span>}
            <button class="wg-icon-btn" disabled={!i} title="上移" onClick={() => move(i, i - 1)}>
              <i class="codicon codicon-arrow-up" />
            </button>
            <button class="wg-icon-btn" disabled={i === steps.length - 1} title="下移" onClick={() => move(i, i + 1)}>
              <i class="codicon codicon-arrow-down" />
            </button>
          </div>
        ))}
        {preview && dropped.map((step) => (
          <div key={step.hash} class="wg-rebase-result drop">删除 {step.hash.slice(0, 7)} · {step.message.split('\n')[0]}</div>
        ))}
      </div>
      <footer>
        <span>{error || (preview ? '执行前会自动保存恢复引用' : '基线 ' + (plan.base?.slice(0, 7) ?? '首条提交'))}</span>
        <button class="wg-mini-btn" disabled={busy} onClick={() => preview ? setPreview(false) : close()}>
          {preview ? '返回编辑' : '取消'}
        </button>
        <button class="wg-mini-btn primary" disabled={busy || !!error}
          onClick={() => preview ? apply(steps) : setPreview(true)}>
          {busy ? '处理中…' : preview ? '执行变基…' : '预览结果'}
        </button>
      </footer>
    </dialog>
  );
}
