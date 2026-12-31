import { tr } from '../shared/i18n.js';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { WorktreeInfo } from '../shared/protocol.js';
import { pathsEqual } from './pathUtils.js';
import { runGit } from './runner.js';

export interface RawWorktreeEntry {
  path: string;
  head: string;
  branch: string | null;
  detached: boolean;
  bare: boolean;
}

export function parseWorktreeListPorcelain(raw: string): RawWorktreeEntry[] {
  const blocks = raw.trim().split(/\r?\n\r?\n/);
  const entries: RawWorktreeEntry[] = [];

  for (const block of blocks) {
    if (!block.trim()) {
      continue;
    }
    const lines = block.split(/\r?\n/);
    let wtPath = '';
    let head = '';
    let branch: string | null = null;
    let detached = false;
    let bare = false;

    for (const line of lines) {
      if (line.startsWith('worktree ')) {
        wtPath = line.slice('worktree '.length).trim();
      } else if (line.startsWith('HEAD ')) {
        head = line.slice('HEAD '.length).trim();
      } else if (line.startsWith('branch ')) {
        const ref = line.slice('branch '.length).trim();
        branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
      } else if (line === 'detached') {
        detached = true;
      } else if (line === 'bare') {
        bare = true;
      }
    }

    if (wtPath) {
      entries.push({ path: path.resolve(wtPath), head, branch, detached, bare });
    }
  }

  return entries;
}

async function countWorktreeChanges(wtPath: string, signal?: AbortSignal): Promise<number> {
  try {
    const res = await runGit(['--no-optional-locks', 'status', '--porcelain', '-z'], {
      cwd: wtPath,
      signal,
      timeoutMs: 5000,
    });
    if (!res.stdout) {
      return 0;
    }
    const tokens = res.stdout.split('\0');
    let count = 0;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!tok) {
        continue;
      }
      count += 1;
      // Rename/copy in porcelain v1 -z consumes an extra NUL token
      if (tok.length >= 2 && (tok[0] === 'R' || tok[0] === 'C' || tok[1] === 'R' || tok[1] === 'C')) {
        i += 1;
      }
    }
    return count;
  } catch {
    return 0;
  }
}

export async function listWorktrees(
  repoRoot: string,
  currentChangeCount?: number,
  signal?: AbortSignal,
): Promise<WorktreeInfo[]> {
  const normalizedRoot = path.resolve(repoRoot);
  const wtRes = await runGit(['worktree', 'list', '--porcelain'], { cwd: repoRoot, signal });
  const rawEntries = parseWorktreeListPorcelain(wtRes.stdout);
  const needsMerged = rawEntries.some(
    (entry, index) => index > 0 && !pathsEqual(entry.path, normalizedRoot) && entry.branch,
  );
  const mergedRes = needsMerged
    ? await runGit(['branch', '--merged'], { cwd: repoRoot, signal, allowNonZeroExit: true })
    : null;
  const mergedBranches = new Set<string>();
  for (const line of mergedRes?.stdout.split(/\r?\n/) ?? []) {
    const cleaned = line.replace(/^[*+\s]+/, '').trim();
    if (cleaned) {
      mergedBranches.add(cleaned);
    }
  }

  const results = await Promise.all(
    rawEntries.map(async (entry, index): Promise<WorktreeInfo> => {
      const isMain = index === 0;
      const isCurrent = pathsEqual(entry.path, normalizedRoot);
      const changeCount =
        isCurrent && currentChangeCount !== undefined
          ? currentChangeCount
          : entry.bare
            ? 0
            : await countWorktreeChanges(entry.path, signal);

      const isMerged = Boolean(
        !isMain && !isCurrent && entry.branch && mergedBranches.has(entry.branch),
      );

      return {
        path: entry.path,
        name: isMain ? tr('主工作树') : path.basename(entry.path),
        head: entry.head,
        branch: entry.branch,
        detached: entry.detached,
        isMain,
        isCurrent,
        isMerged,
        changeCount,
      };
    }),
  );

  return results;
}

export async function addWorktree(
  repoRoot: string,
  targetPath: string,
  branchName: string,
  createNewBranch: boolean,
  copyIgnoredFiles: string[] = [],
): Promise<{ copiedFiles: string[] }> {
  const args = createNewBranch
    ? ['worktree', 'add', '-b', branchName, targetPath]
    : ['worktree', 'add', targetPath, branchName];
  await runGit(args, { cwd: repoRoot });

  const copiedFiles: string[] = [];
  for (const rel of copyIgnoredFiles) {
    const trimmed = rel.trim();
    if (!trimmed) continue;
    const src = path.join(repoRoot, trimmed);
    const dst = path.join(targetPath, trimmed);
    try {
      const stat = await fs.stat(src);
      await fs.mkdir(path.dirname(dst), { recursive: true });
      if (stat.isDirectory()) {
        await fs.cp(src, dst, { recursive: true, force: false });
      } else {
        await fs.copyFile(src, dst);
      }
      copiedFiles.push(trimmed);
    } catch {
      // Source ignored file does not exist or cannot be copied; skip silently
    }
  }
  return { copiedFiles };
}

export async function removeWorktree(
  repoRoot: string,
  targetPath: string,
  force = false,
): Promise<void> {
  const args = force
    ? ['worktree', 'remove', '--force', targetPath]
    : ['worktree', 'remove', targetPath];
  await runGit(args, { cwd: repoRoot });
}

export async function pruneWorktrees(repoRoot: string): Promise<void> {
  await runGit(['worktree', 'prune'], { cwd: repoRoot });
}
