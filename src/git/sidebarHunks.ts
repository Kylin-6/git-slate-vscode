import { tr } from '../shared/i18n.js';
import { createHash } from 'node:crypto';
import type { SidebarHunk } from '../shared/protocol.js';
import { readGitBytes, runGit } from './runner.js';

interface HunkPatch {
  preview: SidebarHunk;
  patch: Buffer;
}

/** Keep the patch bytes in the extension. Only bounded previews go to the sidebar. */
export async function readHunks(cwd: string, path: string, staged: boolean, previewLines = 12): Promise<HunkPatch[]> {
  const bytes = await readGitBytes(cwd, [
    '--literal-pathspecs', 'diff', ...(staged ? ['--cached'] : []), '--no-color', '--no-ext-diff',
    '--no-textconv', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', '-U3', '--', path,
  ]);
  if (bytes.length > 2 * 1024 * 1024) throw new Error(tr('差异超过 2 MB，请打开合并差异查看'));
  // latin1 is a byte-for-byte intermediate so splitting never changes CRLF or non-UTF8 content.
  const [header, ...chunks] = bytes.toString('latin1').split(/(?=^@@ -\d)/m);
  if (/^(old mode|new mode|new file mode|deleted file mode|index .+ 160000)/m.test(header)) return [];
  return chunks.map((chunk) => {
    const patch = Buffer.from(header + chunk, 'latin1');
    const id = createHash('sha256').update(staged ? 'S' : 'W').update(patch).digest('hex');
    // Content and surrounding context survive line shifts after committing another hunk.
    const key = createHash('sha256').update(chunk.slice(chunk.indexOf('\n') + 1), 'latin1').digest('hex');
    const [line, ...body] = Buffer.from(chunk, 'latin1').toString('utf8').split(/\r?\n/);
    const changes = body.filter((l) => l[0] === '+' || l[0] === '-');
    const additions = changes.filter((l) => l[0] === '+').length;
    const start = Number(/\+(\d+)/.exec(line)?.[1] ?? 1);
    return {
      patch,
      preview: {
        id, key, staged, start, summary: `+${additions} −${changes.length - additions}`,
        lines: changes.slice(0, previewLines).map((l) => l.slice(0, 300)),
        truncated: changes.length > previewLines || changes.some((l) => l.length > 300),
      },
    };
  });
}

export async function resolveHunk(cwd: string, path: string, staged: boolean, id: string): Promise<Buffer> {
  const item = (await readHunks(cwd, path, staged)).find((h) => h.preview.id === id);
  if (!item) throw new Error(tr('代码块已变化，请重新展开文件后操作'));
  return item.patch;
}

export async function modifyHunk(cwd: string, patch: Buffer, action: 'stage' | 'unstage' | 'discard'): Promise<void> {
  const args = ['apply', '--whitespace=nowarn'];
  if (action !== 'discard') args.push('--cached');
  if (action !== 'stage') args.push('--reverse');
  await runGit([...args, '-'], { cwd, stdin: patch });
}

export async function listPatch(
  cwd: string, path: string, assigned: { key: string; listId: string }[], listId: string,
): Promise<Buffer> {
  const hunks = await readHunks(cwd, path, false);
  const owners = new Map(assigned.map((h) => [h.key, h.listId]));
  const selected = hunks.filter((h) => owners.get(h.preview.key) === listId);
  if (!selected.length || owners.size !== hunks.length || new Set(hunks.map((h) => h.preview.key)).size !== hunks.length ||
      hunks.some((h) => !owners.has(h.preview.key))) {
    throw new Error(tr('{0} 的代码块已改变，请在文件菜单取消拆分后重新分配', path));
  }
  return Buffer.concat(selected.map(({ patch }, i) => i ? patch.subarray(patch.indexOf('\n@@ -') + 1) : patch));
}
