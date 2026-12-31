import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';
import type { CommitWebviewMessage } from '../shared/protocol.js';
import type { CombinedDiffManager } from '../views/combinedDiffManager.js';
import { dropShelf, listShelves, restoreShelf, shelfFiles } from '../git/shelf.js';
import { treePatch } from '../git/patch.js';
import { savePatch } from './patch.js';

export async function promptShelf(count: number, description: string): Promise<string | undefined> {
  return vscode.window.showInputBox({
    title: tr('搁置 {0} 个{1}', count, description),
    prompt: tr('保存到本地搁置架并从工作区移走。恢复时会作为未暂存的改动应用。'),
    value: new Date().toLocaleString(),
    validateInput: (s) => !s.trim() ? tr('请输入搁置名称') : undefined,
  });
}

export async function shelfAction(
  cwd: string, msg: Extract<CommitWebviewMessage, { type: 'shelf' }>, diff: CombinedDiffManager,
): Promise<boolean> {
  const item = (await listShelves(cwd)).find((s) => s.ref === msg.ref);
  if (!item) throw new Error(tr('此搁置记录已不存在，请刷新搁置架'));
  if (msg.action === 'drop') {
    const answer = await vscode.window.showWarningMessage(tr('删除搁置副本“{0}”？', item.name), { modal: true }, tr('删除副本'));
    if (answer === tr('删除副本')) await dropShelf(cwd, item);
    return answer === tr('删除副本');
  }
  if (msg.action === 'restore') {
    const files = await shelfFiles(cwd, item);
    const picked = await vscode.window.showQuickPick(files.map((path) => ({ label: path, path, picked: true })), {
      title: tr('从“{0}”恢复文件', item.name), canPickMany: true, placeHolder: tr('部分恢复始终保留完整副本'),
    });
    if (!picked?.length) return false;
    const all = picked.length === files.length;
    const answer = await vscode.window.showInformationMessage(
      tr('恢复 {0} 个文件到当前工作区？', picked.length),
      { modal: true, detail: tr('{0}\n补丁无法干净应用时将停止，保留搁置副本。', cwd) },
      tr('恢复并保留副本'), ...(all ? [tr('恢复后删除副本')] : []),
    );
    if (!answer) return false;
    await restoreShelf(cwd, item, picked.map((p) => p.path), answer === tr('恢复并保留副本'));
    void vscode.window.showInformationMessage(tr('GitSlate: 已恢复 {0} 个文件', picked.length));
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
