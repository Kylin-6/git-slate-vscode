import { tr } from '../shared/i18n.js';
import { detectRepoOperation } from './conflict.js';
import { runGit } from './runner.js';

export interface CleanupBranch {
  name: string;
  oid: string;
  merged: boolean;
  upstreamGone: boolean;
  blocked?: string;
}

export interface CleanupPreview {
  head: string;
  base: string;
  branches: CleanupBranch[];
}

const protectedName = /^(?:main|master|develop(?:ment)?|dev|trunk|production|prod|stable|release(?:s)?)(?:\/|$)/i;

export async function previewCleanup(cwd: string, protectedPatterns: string[] = []): Promise<CleanupPreview> {
  const [symbolic, current, gitDir] = await Promise.all([
    runGit(['symbolic-ref', '-q', 'HEAD'], { cwd, allowNonZeroExit: true }),
    runGit(['rev-parse', '--verify', 'HEAD'], { cwd, allowNonZeroExit: true }),
    runGit(['rev-parse', '--absolute-git-dir'], { cwd }),
  ]);
  if (symbolic.exitCode || current.exitCode) throw new Error(tr('请先切换到已有提交的本地分支'));
  if (await detectRepoOperation(gitDir.stdout.trim(), 0)) throw new Error(tr('请先完成或中止当前 Git 操作'));
  const head = current.stdout.trim();
  const base = symbolic.stdout.trim().slice('refs/heads/'.length);
  const [all, merged, trees] = await Promise.all([
    runGit(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(upstream)%00%(symref)',
      'refs/heads', 'refs/remotes'], { cwd }),
    runGit(['for-each-ref', `--merged=${head}`, '--format=%(refname)', 'refs/heads'], { cwd }),
    runGit(['worktree', 'list', '--porcelain', '-z'], { cwd }),
  ]);
  const records = all.stdout.trimEnd().split('\n').map((line) => line.split('\0'));
  const refs = new Set(records.map(([ref]) => ref));
  const mergedRefs = new Set(merged.stdout.split(/\r?\n/));
  const checkedOut = new Set(trees.stdout.split('\0').filter((t) => t.startsWith('branch ')).map((t) => t.slice(7)));
  const defaults = new Set(records.filter(([ref]) => ref.startsWith('refs/remotes/') && ref.endsWith('/HEAD'))
    .map(([, , , target]) => target?.replace(/^refs\/remotes\/[^/]+\//, '')));
  const branches: CleanupBranch[] = [];
  for (const [ref, oid, upstream, symref] of records) {
    if (!ref.startsWith('refs/heads/')) continue;
    const name = ref.slice('refs/heads/'.length);
    const merged = mergedRefs.has(ref);
    const protectedByUser = protectedPatterns.some((pattern) =>
      pattern.endsWith('/*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern);
    let blocked: string | undefined;
    if (name === base) blocked = tr('当前分支');
    else if (checkedOut.has(ref)) blocked = tr('其他工作树正在使用');
    else if (symref || protectedName.test(name) || defaults.has(name) || protectedByUser) blocked = tr('受保护分支');
    else if (!merged) blocked = tr('未合并');
    branches.push({ name, oid, merged, upstreamGone: !!upstream && !refs.has(upstream), blocked });
  }
  return { base, head, branches };
}

export async function cleanBranches(
  cwd: string, preview: CleanupPreview, names: string[], protectedPatterns: string[] = [],
) {
  const fresh = await previewCleanup(cwd, protectedPatterns);
  const previous = new Map(preview.branches.map((b) => [b.name, b]));
  const current = new Map(fresh.branches.map((b) => [b.name, b]));
  const chosen = [...new Set(names)];
  if (!chosen.length || fresh.base !== preview.base || fresh.head !== preview.head || chosen.some((name) => {
    const old = previous.get(name);
    const next = current.get(name);
    return !old || old.blocked || !next || next.blocked || old.oid !== next.oid;
  })) throw new Error(tr('分支状态已变化或含受保护的分支，已取消清理，请重新预览'));

  // Use Git's non-force deletion so Git rechecks worktrees and upstream ancestry.
  const result = await runGit(['branch', '-d', '--', ...chosen], { cwd, allowNonZeroExit: true });
  if (result.exitCode) throw new Error(tr('部分或全部分支未删除，请核对分支列表。{0}', result.stderr.trim()));
}
