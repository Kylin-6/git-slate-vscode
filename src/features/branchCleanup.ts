import * as vscode from 'vscode';
import { cleanBranches, previewCleanup } from '../git/cleanup.js';

export async function showBranchCleanup(root: string): Promise<void> {
  const preview = await previewCleanup(root);
  const candidates = preview.branches.filter((b) => !b.blocked);
  const blocked = preview.branches.filter((b) => b.blocked);
  const options = [...candidates, ...blocked].map((b) => ({
    label: `$(${b.blocked ? 'lock' : 'git-branch'}) ${b.name}`,
    description: [b.blocked ?? '已合并', b.upstreamGone ? '上游已不存在' : '', b.oid.slice(0, 8)].filter(Boolean).join(' · '),
    picked: !b.blocked, branch: b,
  }));
  const picked = await vscode.window.showQuickPick(options, {
    title: `清理本地分支 · 已合并到 ${preview.base} 的候选项 ${candidates.length} 个`,
    placeHolder: '仅使用本地引用，带锁的分支始终保留。可先抓取并修剪远端引用。',
    canPickMany: true, matchOnDescription: true,
  });
  const selected = picked?.filter((item) => !item.branch.blocked).map((item) => item.branch);
  if (!selected?.length) return;
  const confirm = await vscode.window.showWarningMessage(
    `删除 ${selected.length} 个已合并到 ${preview.base} 的本地分支？`,
    { modal: true, detail: `${root}\n${selected.map((b) => `${b.name}  ${b.oid.slice(0, 8)}`).join('\n')}\n仅执行 git branch -d，不更改远端。` },
    '删除本地分支',
  );
  if (confirm !== '删除本地分支') return;
  await cleanBranches(root, preview, selected.map((b) => b.name));
  void vscode.window.showInformationMessage(`GitSlate: 已清理 ${selected.length} 个本地分支`);
}
