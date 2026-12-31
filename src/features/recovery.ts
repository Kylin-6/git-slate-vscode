import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';
import { runGit } from '../git/runner.js';

export const autoStashWarning = () => tr('将自动贮藏已跟踪的改动，变基结束或中止时恢复。原有暂存状态可能改变，恢复冲突时请检查贮藏列表。');

export async function showBackups(root: string): Promise<void> {
  const { stdout } = await runGit([
    'for-each-ref', '--sort=-refname', '--format=%(refname)%00%(objectname)%00%(subject)', 'refs/gitslate/backup/',
  ], { cwd: root });
  const items = stdout.split('\n').flatMap((line) => {
    const [ref, hash, subject] = line.split('\0');
    const match = /^refs\/gitslate\/backup\/(\d{13})-[a-f0-9]+$/.exec(ref);
    if (!match || !hash) return [];
    return [{ label: `${hash.slice(0, 8)}  ${subject}`, description: new Date(Number(match[1])).toLocaleString(), hash }];
  });
  if (!items.length) {
    void vscode.window.showInformationMessage(tr('GitSlate: 尚无历史操作恢复点'));
    return;
  }
  const item = await vscode.window.showQuickPick(items, { title: tr('从恢复点新建分支 · 保留当前分支和工作区'), placeHolder: root });
  if (!item) return;
  const name = (await vscode.window.showInputBox({
    title: tr('恢复分支名称'), value: `recover-${item.hash.slice(0, 8)}`,
    prompt: tr('在操作前的提交上创建分支，当前分支保持不变'),
  }))?.trim();
  if (!name) return;
  await runGit(['check-ref-format', '--branch', name], { cwd: root });
  await runGit(['branch', '--', name, item.hash], { cwd: root });
  void vscode.window.showInformationMessage(tr('GitSlate: 已创建恢复分支 {0}', name));
}
