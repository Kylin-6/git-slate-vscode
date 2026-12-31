import { tr } from '../shared/i18n.js';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { RepoOperationState, RepoOperationType } from '../shared/protocol.js';
import { runGit } from './runner.js';

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readTrimmed(p: string): Promise<string | undefined> {
  try {
    const text = await fs.readFile(p, 'utf8');
    return text.trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Inspect the real .git directory (compatible with worktrees) to detect
 * in-progress merge, rebase, cherry-pick, or revert operations.
 */
export async function detectRepoOperation(
  gitDir: string,
  conflictCount: number,
): Promise<RepoOperationState | null> {
  const [hasRebaseMerge, hasRebaseApply, hasRebaseHead, hasMerge, hasCherryPick, hasRevert] =
    await Promise.all([
      exists(path.join(gitDir, 'rebase-merge')),
      exists(path.join(gitDir, 'rebase-apply')),
      exists(path.join(gitDir, 'REBASE_HEAD')),
      exists(path.join(gitDir, 'MERGE_HEAD')),
      exists(path.join(gitDir, 'CHERRY_PICK_HEAD')),
      exists(path.join(gitDir, 'REVERT_HEAD')),
    ]);

  if (hasRebaseMerge || hasRebaseApply || hasRebaseHead) {
    const rebaseDir = hasRebaseMerge
      ? path.join(gitDir, 'rebase-merge')
      : path.join(gitDir, 'rebase-apply');
    const [msgnum, end, headName] = await Promise.all([
      readTrimmed(path.join(rebaseDir, 'msgnum')),
      readTrimmed(path.join(rebaseDir, 'end')),
      readTrimmed(path.join(rebaseDir, 'head-name')),
    ]);
    const branch = headName?.replace(/^refs\/heads\//, '');
    const progress = msgnum && end ? ` (${msgnum}/${end})` : '';
    return {
      type: 'rebase',
      label: tr('正在变基{0}{1}', branch ? ` ${branch}` : '', progress),
      canSkip: true,
      conflictCount,
    };
  }

  if (hasMerge) {
    return {
      type: 'merge',
      label: tr('正在合并 (Merge)'),
      canSkip: false,
      conflictCount,
    };
  }

  if (hasCherryPick) {
    return {
      type: 'cherry-pick',
      label: tr('正在拣选提交 (Cherry-pick)'),
      canSkip: true,
      conflictCount,
    };
  }

  if (hasRevert) {
    return {
      type: 'revert',
      label: tr('正在回滚提交 (Revert)'),
      canSkip: true,
      conflictCount,
    };
  }

  return null;
}

// Rebase can exit successfully even if the final autostash application conflicted.
export class AutoStashConflict extends Error {}

export async function checkRebaseRestore(cwd: string): Promise<void> {
  const unmerged = await runGit(['ls-files', '--unmerged', '-z'], { cwd });
  if (unmerged.stdout) {
    throw new AutoStashConflict(tr('变基操作已结束，恢复自动贮藏时发生冲突。请处理冲突并检查贮藏副本，不要再次执行变基。'));
  }
}

export async function runConflictOperation(
  repoRoot: string,
  opType: RepoOperationType,
  action: 'continue' | 'skip' | 'abort',
): Promise<void> {
  if (opType === 'merge') {
    if (action === 'abort') {
      await runGit(['merge', '--abort'], { cwd: repoRoot });
      return;
    }
    if (action === 'continue') {
      await runGit(['merge', '--continue'], {
        cwd: repoRoot,
        env: { GIT_EDITOR: 'true' },
      });
      return;
    }
    throw new Error(tr('合并操作不支持跳过'));
  }

  const flag = action === 'continue' ? '--continue' : action === 'skip' ? '--skip' : '--abort';
  await runGit([opType, flag], {
    cwd: repoRoot,
    env: { GIT_EDITOR: 'true' },
  });
  if (opType === 'rebase') await checkRebaseRestore(repoRoot);
}
