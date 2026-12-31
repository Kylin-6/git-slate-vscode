import { tr } from '../shared/i18n.js';
import { randomUUID } from 'node:crypto';
import type { Shelf } from '../shared/protocol.js';
import { withTemporaryIndex, type PartialFile } from './operations.js';
import { applyPatch, previewPatch, treePatch, workingRange, type TreeRange } from './patch.js';
import { runGit } from './runner.js';

const prefix = 'refs/gitslate/shelves/';

export async function listShelves(cwd: string): Promise<Shelf[]> {
  const result = await runGit([
    'for-each-ref', '--sort=-refname', '--format=%(refname)%00%(objectname)%00%(parent)%00%(subject)', prefix,
  ], { cwd });
  return result.stdout.split(/\r?\n/).flatMap((line) => {
    const [ref, to, from, name] = line.split('\0');
    const id = ref.slice(prefix.length);
    if (!/^\d{13}-[a-f0-9-]{36}$/.test(id) || !/^[a-f0-9]{40,64}$/.test(from)) return [];
    return [{ ref, to, from, name, timestamp: Number(id.slice(0, 13)) }];
  });
}

export async function shelfFiles(cwd: string, shelf: Shelf): Promise<string[]> {
  const result = await runGit(['diff', '--no-renames', '--name-only', '-z', shelf.from, shelf.to, '--'], { cwd });
  return result.stdout.split('\0').filter(Boolean);
}

export async function dropShelf(cwd: string, shelf: Shelf): Promise<void> {
  if (!shelf.ref.startsWith(prefix)) throw new Error(tr('无效的搁置记录'));
  await runGit(['update-ref', '-d', shelf.ref, shelf.to], { cwd });
}

export async function restoreShelf(cwd: string, shelf: Shelf, paths: string[], keep: boolean): Promise<void> {
  const files = await shelfFiles(cwd, shelf);
  const selected = new Set(paths);
  if (!files.length || !paths.length || paths.some((p) => !files.includes(p))) throw new Error(tr('所选文件已改变'));
  const patch = await treePatch(cwd, shelf, paths);
  await previewPatch(cwd, patch);
  await applyPatch(cwd, patch);
  // Partial restores always keep the original, so no other file can be lost.
  if (!keep && selected.size === files.length) await dropShelf(cwd, shelf);
}

async function saveShelf(cwd: string, name: string, range: TreeRange): Promise<Shelf> {
  const title = name.replace(/[\r\n]+/g, ' ').trim();
  if (!title) throw new Error(tr('请输入搁置名称'));
  const env = {
    GIT_AUTHOR_NAME: 'GitSlate', GIT_AUTHOR_EMAIL: 'shelf@localhost',
    GIT_COMMITTER_NAME: 'GitSlate', GIT_COMMITTER_EMAIL: 'shelf@localhost',
  };
  const commit = async (tree: string, message: string, parent?: string) =>
    (await runGit(['-c', 'commit.gpgSign=false', 'commit-tree', tree, ...(parent ? ['-p', parent] : [])], {
      cwd, env, stdin: message + '\n',
    })).stdout.trim();
  const type = (await runGit(['cat-file', '-t', range.from], { cwd })).stdout.trim();
  const from = type === 'tree' ? await commit(range.from, 'GitSlate shelf base') : range.from;
  const to = await commit(range.to, title, from);
  const timestamp = Date.now();
  const ref = `${prefix}${timestamp}-${randomUUID()}`;
  await runGit(['update-ref', ref, to, ''], { cwd });
  return { ref, from, to, timestamp, name: title };
}

async function removeSavedPatch(cwd: string, patch: Buffer): Promise<void> {
  const args = ['apply', '--reverse', '--whitespace=nowarn'];
  await runGit([...args, '--check', '-'], { cwd, stdin: patch });
  await runGit([...args, '-'], { cwd, stdin: patch });
}

export async function shelvePaths(
  cwd: string, name: string, paths: string[], parts: PartialFile[] = [],
): Promise<Shelf> {
  if (!paths.length && !parts.length) throw new Error(tr('请先选择文件'));
  const diffNames = async (extra: string[]) => (await runGit([
    '--literal-pathspecs', 'diff', ...extra, '--no-renames', '--name-only', '-z', '--', ...paths,
  ], { cwd })).stdout.split('\0').filter(Boolean);
  const readIndex = async () => (await runGit([
    '--literal-pathspecs', 'ls-files', '--stage', '-z', '--', ...paths,
  ], { cwd })).stdout;
  const [staged, unstaged, index] = paths.length
    ? await Promise.all([diffNames(['--cached']), diffNames([]), readIndex()]) : [[], [], ''];
  if (index.split('\0').some((line) => /^\d+ [a-f0-9]+ [123]\t/.test(line))) {
    throw new Error(tr('请先解决所选文件的冲突'));
  }
  const partial = new Set(staged);
  if (unstaged.some((p) => partial.has(p))) {
    throw new Error(tr('所选文件有部分暂存的改动，请先取消暂存或只搁置未暂存的代码块'));
  }

  const range = await workingRange(cwd, paths, parts);
  const raw = await runGit(['diff', '--raw', '--no-renames', '-z', range.from, range.to, '--'], { cwd });
  const records = raw.stdout.split('\0');
  const selected = new Set([...paths, ...parts.map((p) => p.path)]);
  for (let i = 0; records[i]; i += 2) {
    if (/^:(160000 |\d+ 160000 )/.test(records[i])) throw new Error(tr('请使用子模块管理处理子模块变更'));
    if (!selected.has(records[i + 1])) throw new Error(tr('文件路径已变化，请刷新工作区后重试'));
  }
  const patch = await treePatch(cwd, range);
  if (!patch.length) throw new Error(tr('没有可搁置的改动'));
  const shelf = await saveShelf(cwd, name, range);
  try {
    const latest = await workingRange(cwd, paths, parts);
    if (latest.from !== range.from || latest.to !== range.to) throw new Error(tr('文件或 HEAD 已变化'));
    if (paths.length && await readIndex() !== index) throw new Error(tr('暂存区已变化'));
    await removeSavedPatch(cwd, patch);
    if (staged.length) {
      await runGit(['--literal-pathspecs', 'reset', '-q', range.from, '--', ...staged], { cwd });
    }
  } catch (error) {
    throw new Error(tr('已保存搁置副本，清理未完成，请核对工作区。{0}', String(error)));
  }
  return shelf;
}

export async function shelveHunk(cwd: string, name: string, patch: Buffer): Promise<Shelf> {
  const from = (await runGit(['write-tree'], { cwd })).stdout.trim();
  const to = await withTemporaryIndex(async (env) => {
    await runGit(['read-tree', from], { cwd, env });
    await runGit(['apply', '--cached', '--whitespace=nowarn', '-'], { cwd, env, stdin: patch });
    return (await runGit(['write-tree'], { cwd, env })).stdout.trim();
  });
  const shelf = await saveShelf(cwd, name, { from, to });
  try {
    await removeSavedPatch(cwd, patch);
  } catch (error) {
    throw new Error(tr('已保存搁置副本，代码块仍在工作区。{0}', String(error)));
  }
  return shelf;
}
