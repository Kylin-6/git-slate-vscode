import type {
  GitBranchItem,
  GitRefsSummary,
  GitStashItem,
  GitTagItem,
} from '../shared/protocol.js';
import { runGit } from './runner.js';
import { formatRelativeChineseTime } from './timeFormat.js';

export function parseTrackShort(track: string): { ahead: number; behind: number } {
  let ahead = 0;
  let behind = 0;
  const aheadMatch = /ahead (\d+)/.exec(track);
  const behindMatch = /behind (\d+)/.exec(track);
  if (aheadMatch) ahead = Number.parseInt(aheadMatch[1], 10) || 0;
  if (behindMatch) behind = Number.parseInt(behindMatch[1], 10) || 0;
  return { ahead, behind };
}

export function parseForEachRef(raw: string): {
  localBranches: GitBranchItem[];
  remoteBranches: GitBranchItem[];
  tags: GitTagItem[];
} {
  const localBranches: GitBranchItem[] = [];
  const remoteBranches: GitBranchItem[] = [];
  const tags: GitTagItem[] = [];

  if (!raw.trim()) {
    return { localBranches, remoteBranches, tags };
  }

  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    if (!line) continue;
    const parts = line.split('\x1f');
    if (parts.length < 6) continue;
    const [refname, shortName, objectName, headMarker, upstreamShort, track] = parts;

    if (refname.startsWith('refs/heads/')) {
      const { ahead, behind } = parseTrackShort(track);
      localBranches.push({
        name: shortName,
        fullName: refname,
        commitHash: objectName,
        isCurrent: headMarker.trim() === '*',
        isRemote: false,
        upstream: upstreamShort || undefined,
        ahead,
        behind,
      });
    } else if (refname.startsWith('refs/remotes/')) {
      // Skip symbolic HEAD pointer like origin/HEAD
      if (shortName.endsWith('/HEAD')) continue;
      remoteBranches.push({
        name: shortName,
        fullName: refname,
        commitHash: objectName,
        isCurrent: false,
        isRemote: true,
        ahead: 0,
        behind: 0,
      });
    } else if (refname.startsWith('refs/tags/')) {
      tags.push({
        name: shortName,
        commitHash: objectName,
      });
    }
  }

  return { localBranches, remoteBranches, tags };
}

export async function listBranches(
  repoRoot: string,
  signal?: AbortSignal,
): Promise<{ localBranches: GitBranchItem[]; remoteBranches: GitBranchItem[] }> {
  const format = [
    '%(refname)',
    '%(refname:short)',
    '%(objectname)',
    '%(HEAD)',
    '%(upstream:short)',
    '%(upstream:track)',
  ].join('%1f');

  const res = await runGit(
    [
      'for-each-ref',
      '--sort=-committerdate',
      `--format=${format}`,
      'refs/heads',
      'refs/remotes',
    ],
    { cwd: repoRoot, signal, allowNonZeroExit: true },
  );

  const { localBranches, remoteBranches } = parseForEachRef(res.stdout);
  return { localBranches, remoteBranches };
}

export async function getGitRefsSummary(
  repoRoot: string,
  signal?: AbortSignal,
): Promise<GitRefsSummary> {
  const format = [
    '%(refname)',
    '%(refname:short)',
    '%(objectname)',
    '%(HEAD)',
    '%(upstream:short)',
    '%(upstream:track)',
  ].join('%1f');

  const [refsRes, stashRes, authorsRes] = await Promise.all([
    runGit(
      [
        'for-each-ref',
        '--sort=-committerdate',
        `--format=${format}`,
        'refs/heads',
        'refs/remotes',
        'refs/tags',
      ],
      { cwd: repoRoot, signal, allowNonZeroExit: true },
    ),
    runGit(['stash', 'list', '--format=%gd%x1f%H%x1f%gs%x1f%at'], {
      cwd: repoRoot,
      signal,
      allowNonZeroExit: true,
    }),
    runGit(['log', '--exclude=refs/gitslate/*', '--all', '-n', '500', '--format=%an'], {
      cwd: repoRoot,
      signal,
      allowNonZeroExit: true,
    }),
  ]);

  const { localBranches, remoteBranches, tags } = parseForEachRef(refsRes.stdout);

  const stashes: GitStashItem[] = [];
  if (stashRes.exitCode === 0 && stashRes.stdout.trim()) {
    for (const line of stashRes.stdout.trim().split(/\r?\n/)) {
      const [ref, hash, message, tsStr] = line.split('\x1f');
      if (!ref) continue;
      const ts = Number.parseInt(tsStr ?? '0', 10) || 0;
      stashes.push({
        ref,
        hash: hash ?? '',
        message: message ?? ref,
        relativeTime: ts ? formatRelativeChineseTime(ts) : '',
      });
    }
  }

  const authorSet = new Set<string>();
  if (authorsRes.exitCode === 0 && authorsRes.stdout.trim()) {
    for (const a of authorsRes.stdout.split(/\r?\n/)) {
      const trimmed = a.trim();
      if (trimmed) authorSet.add(trimmed);
    }
  }

  return {
    localBranches,
    remoteBranches,
    tags,
    stashes,
    authors: Array.from(authorSet).sort((a, b) => a.localeCompare(b)),
  };
}
