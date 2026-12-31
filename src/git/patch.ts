import { tr } from '../shared/i18n.js';
import { stageSelection, withTemporaryIndex, type PartialFile } from './operations.js';
import { readGitBytes, runGit } from './runner.js';

export interface TreeRange {
  from: string;
  to: string;
}

export async function emptyTree(cwd: string): Promise<string> {
  return (await runGit(['mktree'], { cwd, stdin: '' })).stdout.trim();
}

export async function workingRange(cwd: string, paths: string[], partial: PartialFile[] = []): Promise<TreeRange> {
  if (!paths.length && !partial.length) throw new Error(tr('请先选择文件'));
  const head = await runGit(['rev-parse', '--verify', 'HEAD'], { cwd, allowNonZeroExit: true });
  const from = head.exitCode ? await emptyTree(cwd) : head.stdout.trim();
  return withTemporaryIndex(async (env) => {
    await runGit(['read-tree', from], { cwd, env });
    await stageSelection(cwd, env, paths, partial);
    const to = (await runGit(['write-tree'], { cwd, env })).stdout.trim();
    return { from, to };
  });
}

export async function treePatch(cwd: string, { from, to }: TreeRange, paths: string[] = []): Promise<Buffer> {
  return readGitBytes(cwd, [
    '--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--binary',
    '--full-index', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', from, to, '--', ...paths,
  ]);
}

export async function previewPatch(cwd: string, patch: Buffer, index = false): Promise<string> {
  if (!patch.length) throw new Error(tr('补丁中没有改动'));
  await runGit(['apply', '--check', '--whitespace=nowarn', ...(index ? ['--index'] : []), '-'], { cwd, stdin: patch });
  const summary = await runGit(['apply', '--stat', '--summary', '-'], { cwd, stdin: patch });
  return summary.stdout.trim();
}

export async function applyPatch(cwd: string, patch: Buffer, index = false): Promise<void> {
  await runGit(['apply', '--whitespace=nowarn', ...(index ? ['--index'] : []), '-'], { cwd, stdin: patch });
}

export async function fileCommitPatch(cwd: string, hash: string, path: string): Promise<Buffer> {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) throw new Error(tr('无效提交号'));
  const parents = (await runGit(['rev-list', '--parents', '-1', hash], { cwd })).stdout.trim().split(' ').slice(1);
  if (parents.length > 1) throw new Error(tr('请从普通提交中拣选单文件'));
  const from = parents[0] ?? await emptyTree(cwd);
  const raw = await runGit(['diff', '-M', '--name-status', '-z', from, hash, '--'], { cwd });
  const tokens = raw.stdout.split('\0');
  for (let i = 0; tokens[i];) {
    const status = tokens[i++];
    const old = status.startsWith('R') ? tokens[i++] : undefined;
    const name = tokens[i++];
    if (name === path) return treePatch(cwd, { from, to: hash }, old ? [old, name] : [name]);
  }
  throw new Error(tr('此提交没有修改该文件'));
}
