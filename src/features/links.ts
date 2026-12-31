import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';
import { getRemote, referenceUrl, fileUrl } from '../git/links.js';
import { getFileContentAtCommit } from '../git/inspect.js';
import { compileAutoLinks, customReferenceUrl } from '../shared/references.js';
import { sanitizeSettingValue } from '../shared/settings.js';
import { runGit } from '../git/runner.js';

export function getAutoLinks() {
  const config = vscode.workspace.getConfiguration('gitslate');
  return compileAutoLinks(sanitizeSettingValue('autolinks', config.get('autolinks')));
}

export async function openReference(root: string, reference: string): Promise<void> {
  try {
    const url = customReferenceUrl(getAutoLinks(), reference) ?? referenceUrl(await getRemote(root), reference);
    await vscode.env.openExternal(vscode.Uri.parse(url));
  } catch (err) {
    void vscode.window.showWarningMessage(String(err));
  }
}

export async function shareCode(
  editor: vscode.TextEditor,
  root: string,
  path: string,
  mode: 'permanent' | 'branch' | 'markdown' | 'open',
): Promise<void> {
  const { document, selection } = editor;
  const start = selection.start.line + 1;
  const end = Math.max(start, selection.end.line + (selection.end.character === 0 ? 0 : 1));
  const remote = await getRemote(root);
  const head = (await runGit(['rev-parse', '--verify', 'HEAD'], { cwd: root })).stdout.trim();
  const lines = (await getFileContentAtCommit(root, head, path)).split(/\r?\n/);
  for (let i = start - 1; i < end; i++) {
    if (lines[i] !== document.lineAt(i).text) {
      throw new Error(tr('所选行与 HEAD 内容不一致，请提交后再分享'));
    }
  }
  const ref = mode === 'branch'
    ? (await runGit(['symbolic-ref', '--short', 'HEAD'], { cwd: root })).stdout.trim()
    : head;
  const url = fileUrl(remote, ref, path, start, end);
  if (mode === 'open') {
    await vscode.env.openExternal(vscode.Uri.parse(url));
  } else {
    const label = path.replace(/[\[\]\\]/g, '\\$&');
    await vscode.env.clipboard.writeText(mode === 'markdown' ? `[${label}#L${start}](<${url}>)` : url);
    void vscode.window.showInformationMessage(tr('GitSlate: 已复制代码链接'));
  }
}
