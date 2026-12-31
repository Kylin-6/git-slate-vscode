import { tr } from '../shared/i18n.js';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { planError, type RebasePlan, type RebaseStep } from '../shared/rebase.js';
import { detectRepoOperation, checkRebaseRestore } from './conflict.js';
import { runGit } from './runner.js';

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await runGit(args, { cwd })).stdout.trim();
}

export async function currentBranchState(root: string) {
  const [branch, head, dir] = await Promise.all([
    git(root, 'symbolic-ref', '--short', 'HEAD'),
    git(root, 'rev-parse', 'HEAD'),
    git(root, 'rev-parse', '--absolute-git-dir'),
  ]);
  if (await detectRepoOperation(dir, 0)) throw new Error(tr('请先完成或中止当前 Git 操作'));
  return { head, branch };
}

async function targetState(root: string, target: string) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(target)) throw new Error(tr('无效的提交号'));
  const state = await currentBranchState(root);
  const check = await runGit(['merge-base', '--is-ancestor', target, state.head], {
    cwd: root, allowNonZeroExit: true,
  });
  if (check.exitCode !== 0) throw new Error(tr('请选择当前分支历史中的提交'));
  return state;
}

export async function prepareFixup(root: string, target: string) {
  const state = await targetState(root, target);
  const tree = await git(root, 'write-tree');
  const summary = await git(root, 'diff', '--shortstat', state.head, tree);
  if (!summary) throw new Error(tr('请先在暂存区或差异视图中暂存要修正的改动'));
  const subject = await git(root, 'show', '-s', '--format=%s', target);
  return { ...state, target, subject, tree, summary };
}

export async function commitFixup(
  root: string, expected: Awaited<ReturnType<typeof prepareFixup>>, mode: 'fixup' | 'squash',
): Promise<void> {
  const fresh = await prepareFixup(root, expected.target);
  if (fresh.tree !== expected.tree || fresh.head !== expected.head || fresh.branch !== expected.branch) {
    throw new Error(tr('分支或暂存内容已改变，请重新确认'));
  }
  await git(root, 'commit', `--${mode}=${expected.target}`, '--no-edit');
}

export async function prepareRebase(root: string, target: string): Promise<RebasePlan> {
  const { head, branch } = await targetState(root, target);
  const parent = (await git(root, 'rev-list', '--parents', '-1', target)).split(' ')[1] ?? null;
  const range = parent ? `${parent}..${head}` : head;
  const [log, remotes] = await Promise.all([
    git(root, 'log', '--reverse', '-z', '--format=%H%x00%P%x00%B', range),
    git(root, 'for-each-ref', '--count=1', '--contains', target, '--format=%(refname)', 'refs/remotes'),
  ]);
  const values = log.split('\0');
  const steps: RebaseStep[] = [];
  for (let i = 0; i + 2 < values.length; i += 3) {
    if (values[i + 1].includes(' ')) throw new Error(tr('所选范围包含合并提交，请选择合并后的线性历史'));
    steps.push({ hash: values[i], message: values[i + 2].trimEnd(), action: 'pick' });
  }
  if (steps[0]?.hash !== target || steps.at(-1)?.hash !== head) throw new Error(tr('无法确认所选提交范围'));
  return { head, branch, base: parent, published: Boolean(remotes), steps };
}

export async function backupHead(root: string, head: string): Promise<string> {
  const backup = `refs/gitslate/backup/${Date.now()}-${head.slice(0, 8)}`;
  await git(root, 'update-ref', backup, head, '');
  return backup;
}

export async function hasTrackedChanges(root: string): Promise<boolean> {
  return !!(await git(root, 'status', '--porcelain', '--untracked-files=no'));
}

export async function applyRebase(
  root: string, plan: RebasePlan, steps: RebaseStep[], autoStash = false,
): Promise<string> {
  const hashes = new Set(plan.steps.map((step) => step.hash));
  if (steps.length !== hashes.size || steps.some((step) => !hashes.delete(step.hash))) {
    throw new Error(tr('变基列表与原始提交不一致'));
  }
  const error = planError(steps);
  if (error) throw new Error(error);

  const todo: string[] = [];
  for (const step of steps) {
    if (step.action !== 'reword') {
      todo.push(`${step.action} ${step.hash}`);
      continue;
    }
    // Store arbitrary multi-line messages as Git blobs. Only a validated object ID
    // enters the sequencer, including when the user continues after a conflict.
    const blob = (await runGit(['hash-object', '-w', '--stdin'], {
      cwd: root, stdin: step.message.trim() + '\n',
    })).stdout.trim();
    if (!/^[0-9a-f]{40,64}$/.test(blob)) throw new Error(tr('无法保存提交说明'));
    todo.push(`pick ${step.hash}`,
      `exec git cat-file blob ${blob} | git commit --amend --only --allow-empty --cleanup=verbatim -F -`);
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gitslate-rebase-'));
  const file = path.join(dir, 'todo');
  try {
    await fs.writeFile(file, todo.join('\n') + '\n');
    const state = await currentBranchState(root);
    if (state.head !== plan.head || state.branch !== plan.branch) {
      throw new Error(tr('分支或 HEAD 已变化，请重新生成变基计划'));
    }
    if (!autoStash && await hasTrackedChanges(root)) {
      throw new Error(tr('请先提交或贮藏工作区和暂存区的改动'));
    }
    const backup = await backupHead(root, plan.head);
    try {
      await runGit([
        '-c', 'rebase.updateRefs=false', '-c', 'rebase.rebaseMerges=false',
        'rebase', '-i', '--no-autosquash', autoStash ? '--autostash' : '--no-autostash', plan.base ?? '--root',
      ], {
        cwd: root, timeoutMs: 300_000,
        env: {
          GITSLATE_TODO: file,
          GIT_SEQUENCE_EDITOR: `sh -c 'cat "$GITSLATE_TODO" > "$1"' --`,
          GIT_EDITOR: 'true',
        },
      });
    } catch (err) {
      throw new Error(tr('变基未完成。恢复引用 {0}。如有冲突，请在侧栏继续或中止。\n{1}', backup, String(err)));
    }
    if (autoStash) await checkRebaseRestore(root);
    return backup;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
