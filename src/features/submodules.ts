import * as vscode from 'vscode';
import { addSubmodule, checkModulePath, listSubmodules, updateSubmodule } from '../git/submodules.js';
import type { SubmoduleInfo } from '../shared/protocol.js';

async function promptAdd(root: string): Promise<void> {
  const url = (await vscode.window.showInputBox({
    title: '添加子模块', prompt: 'HTTPS 或 SSH 仓库地址，请勿包含访问令牌',
  }))?.trim();
  if (!url) return;
  const target = (await vscode.window.showInputBox({
    title: '子模块目录', prompt: '仓库内尚不存在的相对路径', value: url.split(/[/:]/).pop()?.replace(/\.git$/, ''),
  }))?.trim();
  if (!target) return;
  const confirmed = await vscode.window.showInformationMessage(
    `克隆子模块到 ${target}？`,
    { modal: true, detail: `${root}\n将访问指定仓库并暂存 .gitmodules 和子模块指针。` }, '添加子模块',
  );
  if (confirmed === '添加子模块') await addSubmodule(root, url, target);
}

export async function manageSubmodules(root: string, selected?: string, add = false): Promise<void> {
  if (add) return promptAdd(root);
  const modules = await listSubmodules(root);
  let item: SubmoduleInfo | undefined;
  if (selected) {
    item = modules.find((m) => m.path === selected);
    if (!item) throw new Error('子模块不存在，请刷新后重试');
  } else {
    const pick = await vscode.window.showQuickPick([
      { label: '$(add) 添加子模块…', module: undefined },
      ...modules.map((module) => ({
        label: module.path, module,
        description: module.conflicted ? '冲突' : !module.current ? '未初始化' :
          `${module.current.slice(0, 8)}${module.dirty ? ' · 有改动' : ''}`,
      })),
    ], { title: '管理子模块' });
    if (!pick) return;
    item = pick.module;
    if (!item) return promptAdd(root);
  }

  const options = [];
  if (item.current) options.push({ label: '$(folder-opened) 在新窗口打开', id: 'open' });
  if (!item.conflicted && !item.dirty) options.push({
    label: item.current ? '$(sync) 更新到父仓库记录的版本…' : '$(cloud-download) 初始化并检出…', id: 'update',
  });
  if (!item.conflicted && item.current) options.push({ label: '$(link) 同步子模块地址…', id: 'sync' });
  const action = await vscode.window.showQuickPick(options, {
    title: item.path,
    placeHolder: item.dirty ? '含未提交改动，已禁用更新' : `目标 ${item.expected.slice(0, 8)}`,
  });
  if (!action) return;
  if (action.id === 'open') {
    const dir = await checkModulePath(root, item.path);
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(dir), true);
    return;
  }
  const sync = action.id === 'sync';
  const answer = await vscode.window.showWarningMessage(
    sync ? `同步 ${item.path} 的远端地址？` : `检出 ${item.path} 到 ${item.expected.slice(0, 8)}？`,
    { modal: true, detail: sync ? '将用 .gitmodules 中的地址更新本地配置。' :
      '可能访问配置的远端。只更新此子模块，Git 通常会将其置于分离 HEAD 状态。' }, '继续',
  );
  if (answer !== '继续') return;
  await updateSubmodule(root, item, sync ? 'sync' : 'update');
  void vscode.window.showInformationMessage(`GitSlate: 已${sync ? '同步地址' : '更新'} ${item.path}`);
}
