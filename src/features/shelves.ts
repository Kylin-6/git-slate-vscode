import * as vscode from 'vscode';
import type { CommitWebviewMessage } from '../shared/protocol.js';
import type { CombinedDiffManager } from '../views/combinedDiffManager.js';
import { dropShelf, listShelves, restoreShelf, shelfFiles } from '../git/shelf.js';
import { treePatch } from '../git/patch.js';
import { savePatch } from './patch.js';

export async function promptShelf(count: number, description: string): Promise<string | undefined> {
  return vscode.window.showInputBox({
    title: `搁置 ${count} 个${description}`,
    prompt: '保存到本地搁置架并从工作区移走。恢复时会作为未暂存的改动应用。',
    value: new Date().toLocaleString(),
    validateInput: (s) => !s.trim() ? '请输入搁置名称' : undefined,
  });
}

export async function shelfAction(
  cwd: string, msg: Extract<CommitWebviewMessage, { type: 'shelf' }>, diff: CombinedDiffManager,
): Promise<boolean> {
  const item = (await listShelves(cwd)).find((s) => s.ref === msg.ref);
  if (!item) throw new Error('此搁置记录已不存在，请刷新搁置架');
  if (msg.action === 'drop') {
    const answer = await vscode.window.showWarningMessage(`删除搁置副本“${item.name}”？`, { modal: true }, '删除副本');
    if (answer === '删除副本') await dropShelf(cwd, item);
    return answer === '删除副本';
  }
  if (msg.action === 'restore') {
    const files = await shelfFiles(cwd, item);
    const picked = await vscode.window.showQuickPick(files.map((path) => ({ label: path, path, picked: true })), {
      title: `从“${item.name}”恢复文件`, canPickMany: true, placeHolder: '部分恢复始终保留完整副本',
    });
    if (!picked?.length) return false;
    const all = picked.length === files.length;
    const answer = await vscode.window.showInformationMessage(
      `恢复 ${picked.length} 个文件到当前工作区？`,
      { modal: true, detail: `${cwd}\n补丁无法干净应用时将停止，保留搁置副本。` },
      '恢复并保留副本', ...(all ? ['恢复后删除副本'] : []),
    );
    if (!answer) return false;
    await restoreShelf(cwd, item, picked.map((p) => p.path), answer === '恢复并保留副本');
    void vscode.window.showInformationMessage(`GitSlate: 已恢复 ${picked.length} 个文件`);
    return true;
  }
  if (msg.action === 'export') {
    await savePatch(cwd, await treePatch(cwd, item), 'shelf');
  } else if (msg.action === 'show') {
    await diff.openRangeDiff(cwd, item.from, item.to);
  } else {
    const files = await shelfFiles(cwd, item);
    await diff.openRangeDiff(cwd, item.to, undefined, files[0], files);
  }
  return false;
}
