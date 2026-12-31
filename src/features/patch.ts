import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';
import { applyPatch, previewPatch } from '../git/patch.js';

export async function savePatch(root: string, patch: Buffer, name = 'changes'): Promise<void> {
  if (!patch.length) throw new Error(tr('没有需要导出的改动'));
  const uri = await vscode.window.showSaveDialog({
    title: tr('导出 Git 补丁'), filters: { 'Git Patch': ['patch', 'diff'] },
    defaultUri: vscode.Uri.joinPath(vscode.Uri.file(root), `${name}.patch`),
  });
  if (!uri) return;
  await vscode.workspace.fs.writeFile(uri, patch);
  void vscode.window.showInformationMessage(tr('GitSlate: 已导出补丁到 {0}', uri.fsPath));
}

export async function confirmPatch(root: string, patch: Buffer, fromCommit?: string): Promise<boolean> {
  const summary = await previewPatch(root, patch, !!fromCommit);
  const action = fromCommit ? tr('应用并暂存') : tr('应用到工作区');
  const choice = await vscode.window.showInformationMessage(
    fromCommit ? tr('拣选 {0} 中的文件改动并暂存？', fromCommit.slice(0, 8)) : tr('将此补丁应用到工作区？'),
    { modal: true, detail: tr('{0}\n{1}\n不会自动提交。', root, summary) }, action,
  );
  if (choice !== action) return false;
  await applyPatch(root, patch, !!fromCommit);
  return true;
}

export async function importPatch(root: string): Promise<void> {
  const selected = await vscode.window.showOpenDialog({
    title: tr('导入 Git 补丁'), filters: { 'Git Patch': ['patch', 'diff'], [tr('所有文件')]: ['*'] },
    canSelectMany: false, canSelectFolders: false,
  });
  if (!selected?.length) return;
  const bytes = Buffer.from(await vscode.workspace.fs.readFile(selected[0]));
  if (await confirmPatch(root, bytes)) void vscode.window.showInformationMessage(tr('GitSlate: 补丁已应用到工作区'));
}
