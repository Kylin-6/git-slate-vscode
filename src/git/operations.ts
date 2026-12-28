import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { GitStashItem, LastCommitInfo } from '../shared/protocol.js';
import type { PullStrategy } from '../shared/settings.js';
import { runGit } from './runner.js';
import { formatRelativeChineseTime } from './timeFormat.js';

export async function getLastCommit(
  repoRoot: string,
  signal?: AbortSignal,
): Promise<LastCommitInfo | null> {
  const res = await runGit(['log', '-1', '--format=%H%x00%h%x00%s%x00%an%x00%at'], {
    cwd: repoRoot,
    signal,
    allowNonZeroExit: true,
  });
  if (res.exitCode !== 0 || !res.stdout.trim()) {
    return null;
  }
  const [hash, shortHash, subject, author, tsStr] = res.stdout.trim().split('\0');
  if (!hash) {
    return null;
  }
  const timestamp = Number.parseInt(tsStr ?? '0', 10) || 0;
  return {
    hash,
    shortHash: shortHash || hash.slice(0, 7),
    subject: subject || '',
    author: author || '',
    timestamp,
    relativeTime: formatRelativeChineseTime(timestamp),
  };
}

async function revParseOrNull(repoRoot: string, ref: string): Promise<string | null> {
  const res = await runGit(['rev-parse', '--verify', ref], {
    cwd: repoRoot,
    allowNonZeroExit: true,
  });
  return res.exitCode === 0 ? res.stdout.trim() : null;
}

/**
 * Commit ONLY the selected paths using an isolated temporary GIT_INDEX_FILE,
 * leaving the user's real Git index (staged changes for unselected files) completely intact.
 */
export async function commitSelectedPaths(
  repoRoot: string,
  options: {
    message: string;
    paths: string[];
    amend?: boolean;
  },
): Promise<string> {
  const message = options.message.trim();
  if (!message) {
    throw new Error('提交信息不能为空');
  }
  const uniquePaths = Array.from(new Set(options.paths.filter(Boolean)));
  if (uniquePaths.length === 0 && !options.amend) {
    throw new Error('请至少勾选一个文件');
  }

  const tmpIndex = path.join(
    os.tmpdir(),
    `gitslate-idx-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
  );

  try {
    const headOid = await revParseOrNull(repoRoot, 'HEAD');
    const env = { GIT_INDEX_FILE: tmpIndex };

    if (headOid) {
      await runGit(['read-tree', headOid], { cwd: repoRoot, env });
    }

    if (uniquePaths.length > 0) {
      await runGit(['add', '-A', '--', ...uniquePaths], { cwd: repoRoot, env });
    }

    const treeRes = await runGit(['write-tree'], { cwd: repoRoot, env });
    const treeHash = treeRes.stdout.trim();

    if (headOid && !options.amend) {
      const headTree = await revParseOrNull(repoRoot, 'HEAD^{tree}');
      if (headTree === treeHash) {
        throw new Error('所选文件相对于 HEAD 没有实际改动');
      }
    }

    const commitArgs = ['commit-tree', treeHash];
    if (options.amend && headOid) {
      // Preserve all parents of HEAD (including merge commits)
      const parentsRes = await runGit(['rev-list', '--parents', '-n', '1', headOid], {
        cwd: repoRoot,
      });
      const parentTokens = parentsRes.stdout.trim().split(/\s+/).slice(1);
      for (const p of parentTokens) {
        commitArgs.push('-p', p);
      }
    } else if (headOid) {
      commitArgs.push('-p', headOid);
    }

    const commitRes = await runGit(commitArgs, {
      cwd: repoRoot,
      stdin: `${message}\n`,
    });
    const newCommitHash = commitRes.stdout.trim();

    const symRefRes = await runGit(['symbolic-ref', '-q', 'HEAD'], {
      cwd: repoRoot,
      allowNonZeroExit: true,
    });
    const reflogMsg = `${options.amend ? 'commit (amend)' : 'commit'}: ${message.split(/\r?\n/)[0]}`;

    if (symRefRes.exitCode === 0 && symRefRes.stdout.trim()) {
      const branchRef = symRefRes.stdout.trim();
      await runGit(['update-ref', '-m', reflogMsg, branchRef, newCommitHash], {
        cwd: repoRoot,
      });
    } else {
      await runGit(['update-ref', '--no-deref', '-m', reflogMsg, 'HEAD', newCommitHash], {
        cwd: repoRoot,
      });
    }

    // Sync ONLY the committed paths in the real index so they match the new HEAD,
    // without touching any other staged files in the real index.
    if (uniquePaths.length > 0) {
      await runGit(['reset', '-q', 'HEAD', '--', ...uniquePaths], {
        cwd: repoRoot,
        allowNonZeroExit: true,
      });
    }

    return newCommitHash;
  } finally {
    await fs.rm(tmpIndex, { force: true }).catch(() => {});
  }
}

export async function commitStaged(
  repoRoot: string,
  options: { message: string; amend?: boolean },
): Promise<string> {
  const message = options.message.trim();
  if (!message) {
    throw new Error('提交信息不能为空');
  }
  const args = ['commit', '-F', '-'];
  if (options.amend) {
    args.push('--amend');
  }
  await runGit(args, { cwd: repoRoot, stdin: `${message}\n` });
  const head = await revParseOrNull(repoRoot, 'HEAD');
  return head ?? '';
}

export async function undoLastCommit(repoRoot: string): Promise<void> {
  const headOid = await revParseOrNull(repoRoot, 'HEAD');
  if (!headOid) {
    throw new Error('当前仓库还没有提交可撤销');
  }
  const parentOid = await revParseOrNull(repoRoot, 'HEAD~1');
  if (parentOid) {
    await runGit(['reset', '--soft', 'HEAD~1'], { cwd: repoRoot });
  } else {
    // Undo initial root commit without losing working tree or index
    await runGit(['update-ref', '-d', 'HEAD'], { cwd: repoRoot });
  }
}

export async function stagePaths(repoRoot: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await runGit(['add', '-A', '--', ...paths], { cwd: repoRoot });
}

export async function unstagePaths(repoRoot: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const headOid = await revParseOrNull(repoRoot, 'HEAD');
  if (headOid) {
    await runGit(['reset', '-q', 'HEAD', '--', ...paths], { cwd: repoRoot });
  } else {
    await runGit(['rm', '--cached', '-q', '--', ...paths], { cwd: repoRoot });
  }
}

export async function discardPaths(
  repoRoot: string,
  paths: string[],
  untracked = false,
): Promise<void> {
  if (paths.length === 0) return;
  if (untracked) {
    await runGit(['clean', '-fd', '--', ...paths], { cwd: repoRoot });
    return;
  }
  const headOid = await revParseOrNull(repoRoot, 'HEAD');
  if (headOid) {
    await runGit(['checkout', 'HEAD', '--', ...paths], { cwd: repoRoot });
  } else {
    await runGit(['checkout', '--', ...paths], { cwd: repoRoot });
  }
}

export async function addToGitignore(repoRoot: string, relPath: string): Promise<void> {
  const ignorePath = path.join(repoRoot, '.gitignore');
  let content = '';
  try {
    content = await fs.readFile(ignorePath, 'utf8');
  } catch {
    // file does not exist yet
  }
  const lines = content.split(/\r?\n/);
  if (lines.includes(relPath)) {
    return;
  }
  const prefix = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
  await fs.writeFile(ignorePath, `${content}${prefix}${relPath}\n`, 'utf8');
}

export async function pushRepo(repoRoot: string): Promise<void> {
  await runGit(['push'], { cwd: repoRoot, timeoutMs: 60_000 });
}

export async function publishBranch(repoRoot: string, branch: string): Promise<void> {
  const remotesRes = await runGit(['remote'], { cwd: repoRoot });
  const remotes = remotesRes.stdout.trim().split(/\r?\n/).filter(Boolean);
  const remote = remotes.includes('origin') ? 'origin' : remotes[0];
  if (!remote) {
    throw new Error('当前仓库未配置任何远程仓库 (remote)');
  }
  await runGit(['push', '-u', remote, branch], { cwd: repoRoot, timeoutMs: 60_000 });
}

export async function pullRepo(
  repoRoot: string,
  strategy: PullStrategy = 'default',
): Promise<void> {
  const args = ['pull'];
  if (strategy === 'rebase') {
    args.push('--rebase');
  } else if (strategy === 'ff-only') {
    args.push('--ff-only');
  }
  await runGit(args, { cwd: repoRoot, timeoutMs: 60_000 });
}

export async function fetchRepo(repoRoot: string): Promise<void> {
  await runGit(['fetch', '--all', '--prune'], { cwd: repoRoot, timeoutMs: 60_000 });
}

export async function checkoutRef(repoRoot: string, ref: string): Promise<void> {
  await runGit(['checkout', ref], { cwd: repoRoot });
}

export async function checkoutBranch(
  repoRoot: string,
  ref: string,
  isRemote = false,
): Promise<string> {
  if (isRemote && ref.includes('/')) {
    const localName = ref.slice(ref.indexOf('/') + 1);
    const existing = await revParseOrNull(repoRoot, `refs/heads/${localName}`);
    if (existing) {
      await runGit(['checkout', localName], { cwd: repoRoot });
    } else {
      await runGit(['checkout', '--track', ref], { cwd: repoRoot });
    }
    return localName;
  }
  await runGit(['checkout', ref], { cwd: repoRoot });
  return ref;
}

export async function deleteBranch(
  repoRoot: string,
  branchName: string,
  force = false,
): Promise<void> {
  await runGit(['branch', force ? '-D' : '-d', branchName], { cwd: repoRoot });
}

export async function renameBranch(
  repoRoot: string,
  oldName: string,
  newName: string,
): Promise<void> {
  await runGit(['branch', '-m', oldName, newName], { cwd: repoRoot });
}

export async function mergeBranch(repoRoot: string, branchName: string): Promise<void> {
  await runGit(['merge', branchName], { cwd: repoRoot });
}

export async function rebaseOntoBranch(repoRoot: string, branchName: string): Promise<void> {
  await runGit(['rebase', branchName], { cwd: repoRoot });
}

export async function createBranchAt(
  repoRoot: string,
  branchName: string,
  startPoint: string,
  checkout = true,
): Promise<void> {
  if (checkout) {
    await runGit(['checkout', '-b', branchName, startPoint], { cwd: repoRoot });
  } else {
    await runGit(['branch', branchName, startPoint], { cwd: repoRoot });
  }
}

export async function cherryPickCommit(repoRoot: string, hash: string): Promise<void> {
  await runGit(['cherry-pick', hash], { cwd: repoRoot });
}

export async function revertCommit(repoRoot: string, hash: string): Promise<void> {
  await runGit(['revert', '--no-edit', hash], { cwd: repoRoot });
}

export async function resetToCommit(
  repoRoot: string,
  hash: string,
  mode: 'soft' | 'mixed' | 'hard',
): Promise<void> {
  await runGit(['reset', `--${mode}`, hash], { cwd: repoRoot });
}

export async function createTagAt(
  repoRoot: string,
  tagName: string,
  hash: string,
  message?: string,
): Promise<void> {
  if (message?.trim()) {
    await runGit(['tag', '-a', tagName, hash, '-m', message.trim()], { cwd: repoRoot });
  } else {
    await runGit(['tag', tagName, hash], { cwd: repoRoot });
  }
}

export async function listStashes(
  repoRoot: string,
  signal?: AbortSignal,
): Promise<GitStashItem[]> {
  const res = await runGit(['stash', 'list', '--format=%gd%x1f%H%x1f%gs%x1f%at'], {
    cwd: repoRoot,
    signal,
    allowNonZeroExit: true,
  });
  if (res.exitCode !== 0 || !res.stdout.trim()) {
    return [];
  }
  const items: GitStashItem[] = [];
  for (const line of res.stdout.trim().split(/\r?\n/)) {
    const [ref, hash, message, tsStr] = line.split('\x1f');
    if (!ref) continue;
    const ts = Number.parseInt(tsStr ?? '0', 10) || 0;
    items.push({
      ref,
      hash: hash ?? '',
      message: message ?? ref,
      relativeTime: ts ? formatRelativeChineseTime(ts) : '',
    });
  }
  return items;
}

export async function stashPush(
  repoRoot: string,
  options: { message?: string; includeUntracked?: boolean } = {},
): Promise<void> {
  const args = ['stash', 'push'];
  if (options.includeUntracked) {
    args.push('-u');
  }
  if (options.message?.trim()) {
    args.push('-m', options.message.trim());
  }
  await runGit(args, { cwd: repoRoot });
}

export async function stashApply(repoRoot: string, ref: string): Promise<void> {
  await runGit(['stash', 'apply', ref], { cwd: repoRoot });
}

export async function stashPop(repoRoot: string, ref: string): Promise<void> {
  await runGit(['stash', 'pop', ref], { cwd: repoRoot });
}

export async function stashDrop(repoRoot: string, ref: string): Promise<void> {
  await runGit(['stash', 'drop', ref], { cwd: repoRoot });
}
