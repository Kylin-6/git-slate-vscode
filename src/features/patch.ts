import * as vscode from 'vscode';
import { applyPatch, previewPatch } from '../git/patch.js';

export async function savePatch(root: string, patch: Buffer, name = 'changes'): Promise<void> {
  if (!patch.length) throw new Error('没有需要导出的改动');
  const uri = await vscode.window.showSaveDialog({
    title: '导出 Git 补丁', filters: { 'Git Patch': ['patch', 'diff'] },
    defaultUri: vscode.Uri.joinPath(vscode.Uri.file(root), `${name}.patch`),
  });
  if (!uri) return;
  await vscode.workspace.fs.writeFile(uri, patch);
  void vscode.window.showInformationMessage(`GitSlate: 已导出补丁到 ${uri.fsPath}`);
}

export async function confirmPatch(root: string, patch: Buffer, fromCommit?: string): Promise<boolean> {
  const summary = await previewPatch(root, patch, !!fromCommit);
  const action = fromCommit ? '应用并暂存' : '应用到工作区';
  const choice = await vscode.window.showInformationMessage(
    fromCommit ? `拣选 ${fromCommit.slice(0, 8)} 中的文件改动并暂存？` : '将此补丁应用到工作区？',
    { modal: true, detail: `${root}\n${summary}\n不会自动提交。` }, action,
  );
  if (choice !== action) return false;
  await applyPatch(root, patch, !!fromCommit);
  return true;
}

export async function importPatch(root: string): Promise<void> {
  const selected = await vscode.window.showOpenDialog({
    title: '导入 Git 补丁', filters: { 'Git Patch': ['patch', 'diff'], '所有文件': ['*'] },
    canSelectMany: false, canSelectFolders: false,
  });
  if (!selected?.length) return;
  const bytes = Buffer.from(await vscode.workspace.fs.readFile(selected[0]));
  if (await confirmPatch(root, bytes)) void vscode.window.showInformationMessage('GitSlate: 补丁已应用到工作区');
}
