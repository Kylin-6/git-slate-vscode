import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';
import { readSetting } from '../configuration.js';
import { cleanBranches, previewCleanup } from '../git/cleanup.js';

export async function showBranchCleanup(root: string): Promise<void> {
  const preview = await previewCleanup(root, readSetting('branches.protectedPatterns'));
  const selection = readSetting('branches.cleanupSelection');
  const candidates = preview.branches.filter((b) => !b.blocked);
  const blocked = preview.branches.filter((b) => b.blocked);
  const options = [...candidates, ...blocked].map((b) => ({
    label: `$(${b.blocked ? 'lock' : 'git-branch'}) ${b.name}`,
    description: [b.blocked ?? tr('已合并'), b.upstreamGone ? tr('上游已不存在') : '', b.oid.slice(0, 8)].filter(Boolean).join(' · '),
    picked: !b.blocked && (selection === 'merged' || (selection === 'gone' && b.upstreamGone)),
    branch: b,
  }));
  const picked = await vscode.window.showQuickPick(options, {
    title: tr('清理本地分支 · 已合并到 {0} 的候选项 {1} 个', preview.base, candidates.length),
    placeHolder: tr('仅使用本地引用，带锁的分支始终保留。可先抓取并修剪远端引用。'),
    canPickMany: true, matchOnDescription: true,
  });
  const selected = picked?.filter((item) => !item.branch.blocked).map((item) => item.branch);
  if (!selected?.length) return;
  const confirm = await vscode.window.showWarningMessage(
    tr('删除 {0} 个已合并到 {1} 的本地分支？', selected.length, preview.base),
    { modal: true, detail: tr('{0}\n{1}\n仅执行 git branch -d，不更改远端。', root, selected.map((b) => `${b.name}  ${b.oid.slice(0, 8)}`).join('\n')) },
    tr('删除本地分支'),
  );
  if (confirm !== tr('删除本地分支')) return;
  await cleanBranches(root, preview, selected.map((b) => b.name), readSetting('branches.protectedPatterns'));
  void vscode.window.showInformationMessage(tr('GitSlate: 已清理 {0} 个本地分支', selected.length));
}
