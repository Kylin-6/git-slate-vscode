import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';
import { getFileContentAtCommit } from '../git/inspect.js';

export const SNAPSHOT_URI_SCHEME = 'gitslate-snapshot';

export class FileSnapshotProvider implements vscode.TextDocumentContentProvider {
  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const params = new URLSearchParams(uri.query);
    const repoRoot = params.get('repo');
    const hash = params.get('hash');
    const pathAtCommit = params.get('path') ?? uri.path.replace(/^\/+/, '');

    if (!repoRoot || !hash || !pathAtCommit) {
      return tr('// 无法加载历史快照：参数不完整');
    }

    try {
      return await getFileContentAtCommit(repoRoot, hash, pathAtCommit);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return tr('// 无法读取 {0}:{1}\n// {2}', hash.slice(0, 7), pathAtCommit, msg);
    }
  }
}

export function buildSnapshotUri(repoRoot: string, hash: string, pathAtCommit: string): vscode.Uri {
  const shortHash = hash.slice(0, 7);
  const cleanPath = pathAtCommit.replace(/^\/+/, '');
  const lastSlash = cleanPath.lastIndexOf('/');
  const dir = lastSlash === -1 ? '' : cleanPath.slice(0, lastSlash);
  const fileName = lastSlash === -1 ? cleanPath : cleanPath.slice(lastSlash + 1);
  // Keep the original file extension at the end so VS Code applies exact syntax highlighting
  const dotIdx = fileName.lastIndexOf('.');
  const displayFileName =
    dotIdx > 0
      ? `${fileName.slice(0, dotIdx)} (${shortHash})${fileName.slice(dotIdx)}`
      : `${fileName} (${shortHash})`;
  const displayPath = dir ? `/${dir}/${displayFileName}` : `/${displayFileName}`;

  const query = new URLSearchParams({
    repo: repoRoot,
    hash,
    path: cleanPath,
  }).toString();

  return vscode.Uri.from({
    scheme: SNAPSHOT_URI_SCHEME,
    path: displayPath,
    query,
  });
}
