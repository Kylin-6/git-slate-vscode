import { tr } from '../shared/i18n.js';
import type { GitLogCommitRow } from '../shared/protocol.js';
import type { RebasePlan, RebaseStep } from '../shared/rebase.js';
import { withTemporaryIndex } from './operations.js';
import { emptyTree, treePatch, type TreeRange } from './patch.js';
import { backupHead, currentBranchState, hasTrackedChanges } from './rebase.js';
import { runGit } from './runner.js';

type Commit = Pick<GitLogCommitRow, 'hash' | 'parents' | 'subject'>;

export function selectCommits(loaded: Commit[], hashes: string[]): Commit[] {
  const wanted = new Set(hashes);
  const rows = loaded.filter((c) => wanted.has(c.hash));
  if (rows.length < 2 || rows.length !== wanted.size) throw new Error(tr('提交列表已改变，请重新选择'));
  return rows;
}

export function squashSelection(plan: RebasePlan, rows: Commit[]): RebaseStep[] {
  const oldestFirst = rows.slice().reverse();
  if (oldestFirst.some((c, i) => c.hash !== plan.steps[i]?.hash)) {
    throw new Error(tr('合并需要当前分支中连续且不含合并点的提交'));
  }
  return plan.steps.map((step, i) => i > 0 && i < rows.length ? { ...step, action: 'squash' } : step);
}

function checkLinearCommits(rows: Commit[]) {
  if (!rows.length || rows.some((row) => row.parents.length > 1)) {
    throw new Error(tr('批量操作需要普通提交，请排除合并提交'));
  }
}

// Input is the visible topological order (newest first). A simple endpoint diff
// would silently include unselected commits in a sparse selection.
export async function selectedRange(cwd: string, rows: Commit[]): Promise<TreeRange> {
  checkLinearCommits(rows);
  const from = rows.at(-1)!.parents[0] ?? await emptyTree(cwd);
  if (rows.every((row, i) => !i || row.hash === rows[i - 1].parents[0])) {
    return { from, to: rows[0].hash };
  }
  return withTemporaryIndex(async (env) => {
    await runGit(['read-tree', from], { cwd, env });
    for (const row of rows.slice().reverse()) {
      const parent = row.parents[0] ?? await emptyTree(cwd);
      const patch = await treePatch(cwd, { from: parent, to: row.hash });
      if (!patch.length) continue;
      const result = await runGit(['apply', '--cached', '--whitespace=nowarn', '-'], {
        cwd, env, stdin: patch, allowNonZeroExit: true,
      });
      if (result.exitCode) throw new Error(tr('{0} 无法单独应用，请一并选择它依赖的提交', row.hash.slice(0, 8)));
    }
    const to = (await runGit(['write-tree'], { cwd, env })).stdout.trim();
    return { from, to };
  });
}

export async function runBatch(
  cwd: string, rows: Commit[], action: 'cherry-pick' | 'revert',
  expected: { branch: string; head: string },
): Promise<string> {
  checkLinearCommits(rows);
  const current = await currentBranchState(cwd);
  if (expected.branch !== current.branch || expected.head !== current.head || await hasTrackedChanges(cwd)) {
    throw new Error(tr('分支、HEAD 或工作区已改变，请确认工作区干净后重试'));
  }
  const backup = await backupHead(cwd, current.head);
  const hashes = rows.map((row) => row.hash);
  if (action === 'cherry-pick') hashes.reverse();
  try {
    await runGit([action, '--no-edit', ...hashes], { cwd, timeoutMs: 300_000, env: { GIT_EDITOR: 'true' } });
  } catch (error) {
    throw new Error(tr('{0} 未完成。可在侧栏继续、跳过或中止。恢复引用 {1}\n{2}', action, backup, String(error)));
  }
  return backup;
}
