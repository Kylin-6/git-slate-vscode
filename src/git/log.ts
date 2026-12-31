import type {
  CommitChangedFile,
  CommitDetail,
  DateFilterPreset,
  DisplayStatus,
  GitLogCommitRow,
  GitLogFilter,
  GitLogRefBadge,
  RangeCompareDetail,
} from '../shared/protocol.js';
import { computeDagLayout, type BranchTips } from './dag.js';
import { runGit } from './runner.js';
import { parseNumstatZ } from './status.js';
import {
  formatDetailRelativeTime,
  formatExactDateTime,
  formatRelativeChineseTime,
} from './timeFormat.js';

export function parseDecorationRefs(decorateRaw: string): GitLogRefBadge[] {
  const trimmed = decorateRaw.trim();
  if (!trimmed) return [];

  const badges: GitLogRefBadge[] = [];
  const parts = trimmed.split(',').map((p) => p.trim()).filter(Boolean);

  for (const part of parts) {
    if (part.startsWith('HEAD -> ')) {
      const rawName = part.slice('HEAD -> '.length).trim();
      const branchName = rawName.startsWith('refs/heads/')
        ? rawName.slice('refs/heads/'.length)
        : rawName;
      badges.push({ name: branchName, type: 'local', isCurrent: true });
    } else if (part === 'HEAD') {
      badges.push({ name: 'HEAD', type: 'head', isCurrent: true });
    } else if (part.startsWith('tag: ')) {
      const rawTag = part.slice('tag: '.length).trim();
      const tagName = rawTag.startsWith('refs/tags/')
        ? rawTag.slice('refs/tags/'.length)
        : rawTag;
      badges.push({ name: tagName, type: 'tag' });
    } else if (part.startsWith('refs/heads/')) {
      badges.push({ name: part.slice('refs/heads/'.length), type: 'local' });
    } else if (part.startsWith('refs/remotes/')) {
      const remoteName = part.slice('refs/remotes/'.length);
      if (remoteName.endsWith('/HEAD')) continue;
      badges.push({ name: remoteName, type: 'remote' });
    } else if (part.startsWith('refs/stash') || part.startsWith('refs/gitslate/')) {
      continue;
    } else if (part.includes('/')) {
      if (part.endsWith('/HEAD')) continue;
      badges.push({ name: part, type: 'remote' });
    } else {
      badges.push({ name: part, type: 'local' });
    }
  }

  return badges;
}

export interface RawCommitRecord {
  hash: string;
  shortHash: string;
  parents: string[];
  subject: string;
  author: string;
  authorMail: string;
  timestamp: number;
  refs: GitLogRefBadge[];
}

export function parseGitLogRecords(raw: string): RawCommitRecord[] {
  if (!raw) return [];
  const records = raw.split('\x1e');
  const commits: RawCommitRecord[] = [];

  for (const rec of records) {
    const cleaned = rec.replace(/^\r?\n/, '');
    if (!cleaned) continue;
    const fields = cleaned.split('\x1f');
    if (fields.length < 8) continue;
    const [hash, shortHash, parentsStr, author, authorMail, tsStr, decorate, subject] = fields;
    if (!hash) continue;
    const timestamp = Number.parseInt(tsStr, 10) || 0;
    commits.push({
      hash,
      shortHash: shortHash || hash.slice(0, 7),
      parents: parentsStr ? parentsStr.trim().split(/\s+/).filter(Boolean) : [],
      author,
      authorMail,
      timestamp,
      refs: parseDecorationRefs(decorate),
      subject: subject ?? '',
    });
  }

  return commits;
}

function buildDateFilterArgs(date: DateFilterPreset): string[] {
  switch (date) {
    case 'today':
      return ['--since=midnight'];
    case '7d':
      return ['--since=7 days ago'];
    case '30d':
      return ['--since=30 days ago'];
    case '1y':
      return ['--since=1 year ago'];
    default:
      return [];
  }
}

const LOG_FORMAT = '%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1e';

interface HistoryPageOptions {
  limit?: number;
  skip?: number;
  previous?: readonly GitLogCommitRow[];
  signal?: AbortSignal;
  tips?: BranchTips;
  pinnedBranches?: string[];
}

async function readHistoryPage(
  cwd: string, args: string[], limit: number, { skip = 0, previous, signal }: HistoryPageOptions,
): Promise<RawCommitRecord[] | undefined> {
  const read = async (start: number, count: number) => {
    const result = await runGit([
      'log', '--topo-order', '--decorate=full', `--max-count=${count}`, `--skip=${start}`, `--format=${LOG_FORMAT}`, ...args,
    ], { cwd, signal, allowNonZeroExit: true });
    return result.exitCode === 0 ? parseGitLogRecords(result.stdout) : undefined;
  };

  // Read one overlapping row. A changed boundary invalidates the cached prefix.
  if (!skip && previous?.length && previous.length < limit) {
    const start = previous.length - 1;
    const tail = await read(start, limit + 1 - start);
    if (!tail) return;
    if (tail[0]?.hash === previous[start].hash) return [...previous.slice(0, start), ...tail];
  }
  return read(skip, limit + 1);
}

export interface CommitLogPageResult {
  commits: GitLogCommitRow[];
  hasMore: boolean;
  totalCount: number | null;
  pendingCount?: Promise<number | null>;
}

export async function getCommitLogPage(
  repoRoot: string,
  filter: GitLogFilter,
  options: HistoryPageOptions & { includeTotalCount?: boolean | 'defer' } = {},
): Promise<CommitLogPageResult> {
  const limit = options.limit ?? 200;
  const skip = options.skip ?? 0;

  const baseFilterArgs: string[] = [];
  if (filter.branch) {
    baseFilterArgs.push(filter.branch);
  } else {
    for (const ref of filter.excludedRefs ?? []) {
      if (/^refs\/(heads|remotes)\/[^*?[\s]+$/.test(ref)) baseFilterArgs.push(`--exclude=${ref}`);
    }
    baseFilterArgs.push('--exclude=refs/gitslate/*', '--all');
  }

  const trimmedSearch = filter.search.trim();
  const isHashQuery = /^[0-9a-f]{4,40}$/i.test(trimmedSearch);

  if (trimmedSearch && !isHashQuery) {
    baseFilterArgs.push(`--grep=${trimmedSearch}`, '--regexp-ignore-case', '--fixed-strings');
  }
  if (filter.author) {
    baseFilterArgs.push(`--author=${filter.author}`, '--fixed-strings');
  }
  baseFilterArgs.push(...buildDateFilterArgs(filter.date));

  const pathTail = filter.path.trim() ? ['--', filter.path.trim()] : [];

  // If user typed a hex hash prefix, try resolving it directly first
  if (isHashQuery) {
    const revRes = await runGit(['rev-parse', '--verify', `${trimmedSearch}^{commit}`], {
      cwd: repoRoot,
      signal: options.signal,
      allowNonZeroExit: true,
    });
    if (revRes.exitCode === 0 && revRes.stdout.trim()) {
      const exactHash = revRes.stdout.trim();
      const showRes = await runGit(['show', '-s', '--decorate=full', `--format=${LOG_FORMAT}`, exactHash], {
        cwd: repoRoot,
        signal: options.signal,
        allowNonZeroExit: true,
      });
      const recs = parseGitLogRecords(showRes.stdout);
      const dag = computeDagLayout(recs, false, undefined, options.pinnedBranches);
      return {
        commits: recs.map((r, i) => ({
          ...r,
          relativeTime: formatRelativeChineseTime(r.timestamp),
          dag: dag[i],
        })),
        hasMore: false,
        totalCount: recs.length,
      };
    }
    // Fallback to grep if hex string didn't resolve as a commit hash
    baseFilterArgs.push(`--grep=${trimmedSearch}`, '--regexp-ignore-case', '--fixed-strings');
  }

  const parsed = await readHistoryPage(repoRoot, [...baseFilterArgs, ...pathTail], limit, options);
  if (!parsed) return { commits: [], hasMore: false, totalCount: 0 };
  const hasMore = parsed.length > limit;
  const sliced = hasMore ? parsed.slice(0, limit) : parsed;
  const filtered = !!(trimmedSearch || filter.author || filter.path || filter.date !== 'all');
  const tips = filtered || filter.branch || filter.excludedRefs?.length ? undefined : options.tips;
  const dag = computeDagLayout(sliced, filtered, tips, options.pinnedBranches);

  const commits: GitLogCommitRow[] = sliced.map((r, idx) => ({
    ...r,
    relativeTime: formatRelativeChineseTime(r.timestamp),
    dag: dag[idx],
  }));

  if (!options.includeTotalCount) return { commits, hasMore, totalCount: null };
  if (!hasMore && !skip) return { commits, hasMore, totalCount: commits.length };

  const pendingCount = runGit(['rev-list', '--count', ...baseFilterArgs, ...pathTail], {
    cwd: repoRoot,
    signal: options.signal,
    allowNonZeroExit: true,
    timeoutMs: 8000,
  }).then((res) => {
    const count = Number.parseInt(res.stdout, 10);
    return res.exitCode === 0 && Number.isFinite(count) ? count : null;
  }).catch(() => null);
  if (options.includeTotalCount === 'defer') {
    return { commits, hasMore, totalCount: null, pendingCount };
  }
  return { commits, hasMore, totalCount: await pendingCount };
}

function mapGitStatusLetter(raw: string): DisplayStatus {
  const ch = raw[0] ?? 'M';
  if (ch === 'A' || ch === 'D' || ch === 'R' || ch === 'C' || ch === 'M') {
    return ch;
  }
  return 'M';
}

function parseNameStatusZ(raw: string): Array<{ status: DisplayStatus; path: string; origPath?: string }> {
  if (!raw) return [];
  const tokens = raw.split('\0');
  const out: Array<{ status: DisplayStatus; path: string; origPath?: string }> = [];

  for (let i = 0; i < tokens.length; i++) {
    const statusTok = tokens[i];
    if (!statusTok) continue;
    const status = mapGitStatusLetter(statusTok);
    if (status === 'R' || status === 'C') {
      const origPath = tokens[i + 1];
      const newPath = tokens[i + 2];
      i += 2;
      if (newPath) {
        out.push({ status, path: newPath, origPath });
      }
    } else {
      const filePath = tokens[i + 1];
      i += 1;
      if (filePath) {
        out.push({ status, path: filePath });
      }
    }
  }
  return out;
}

export async function getCommitDetail(
  repoRoot: string,
  hash: string,
  signal?: AbortSignal,
): Promise<CommitDetail> {
  const metaFormat = '%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1f%b';
  const [metaRes, nameStatusRes, numstatRes, containsRes] = await Promise.all([
    runGit(['show', '-s', '--decorate=full', `--format=${metaFormat}`, hash], { cwd: repoRoot, signal }),
    runGit(['diff-tree', '--no-commit-id', '-r', '-m', '--first-parent', '--root', '--name-status', '-z', hash], {
      cwd: repoRoot,
      signal,
      allowNonZeroExit: true,
    }),
    runGit(['diff-tree', '--no-commit-id', '-r', '-m', '--first-parent', '--root', '--numstat', '-z', hash], {
      cwd: repoRoot,
      signal,
      allowNonZeroExit: true,
    }),
    runGit(['branch', '--contains', hash, '--format=%(refname:short)'], {
      cwd: repoRoot,
      signal,
      allowNonZeroExit: true,
      timeoutMs: 5000,
    }),
  ]);

  const fields = metaRes.stdout.split('\x1f');
  const [
    fullHash = hash,
    shortHash = hash.slice(0, 7),
    parentsStr = '',
    author = '',
    authorMail = '',
    tsStr = '0',
    decorate = '',
    subject = '',
    ...bodyRest
  ] = fields;
  const body = bodyRest.join('\x1f').trim();
  const timestamp = Number.parseInt(tsStr, 10) || 0;

  const statusList = parseNameStatusZ(nameStatusRes.stdout);
  const numstatMap = parseNumstatZ(numstatRes.stdout);

  let totalAdditions = 0;
  let totalDeletions = 0;
  const files: CommitChangedFile[] = statusList.map((item) => {
    const stat = numstatMap.get(item.path);
    const additions = stat?.additions ?? 0;
    const deletions = stat?.deletions ?? 0;
    totalAdditions += additions;
    totalDeletions += deletions;
    return {
      path: item.path,
      origPath: item.origPath,
      status: item.status,
      additions,
      deletions,
      isBinary: stat?.isBinary ?? false,
    };
  });

  const containingBranches =
    containsRes.exitCode === 0
      ? containsRes.stdout
          .split(/\r?\n/)
          .map((b) => b.trim())
          .filter(Boolean)
      : [];

  return {
    hash: fullHash,
    shortHash,
    parents: parentsStr ? parentsStr.trim().split(/\s+/).filter(Boolean) : [],
    subject,
    body,
    author,
    authorMail,
    timestamp,
    exactTime: formatExactDateTime(timestamp),
    relativeTime: formatDetailRelativeTime(timestamp),
    containingBranches,
    refs: parseDecorationRefs(decorate),
    files,
    totalAdditions,
    totalDeletions,
  };
}

export async function getRangeCompareDetail(
  repoRoot: string,
  fromHash: string,
  toHash: string,
  signal?: AbortSignal,
): Promise<RangeCompareDetail> {
  const [nameStatusRes, numstatRes] = await Promise.all([
    runGit(['diff', '--name-status', '-z', fromHash, toHash], {
      cwd: repoRoot,
      signal,
      allowNonZeroExit: true,
    }),
    runGit(['diff', '--numstat', '-z', fromHash, toHash], {
      cwd: repoRoot,
      signal,
      allowNonZeroExit: true,
    }),
  ]);

  const statusList = parseNameStatusZ(nameStatusRes.stdout);
  const numstatMap = parseNumstatZ(numstatRes.stdout);

  let totalAdditions = 0;
  let totalDeletions = 0;
  const files: CommitChangedFile[] = statusList.map((item) => {
    const stat = numstatMap.get(item.path);
    const additions = stat?.additions ?? 0;
    const deletions = stat?.deletions ?? 0;
    totalAdditions += additions;
    totalDeletions += deletions;
    return {
      path: item.path,
      origPath: item.origPath,
      status: item.status,
      additions,
      deletions,
      isBinary: stat?.isBinary ?? false,
    };
  });

  return {
    fromHash,
    fromShortHash: fromHash.slice(0, 7),
    toHash,
    toShortHash: toHash.slice(0, 7),
    files,
    totalAdditions,
    totalDeletions,
  };
}

export interface TimelineLogPageResult {
  commits: GitLogCommitRow[];
  hasMore: boolean;
}

/**
 * Resolve the base/upstream merge-base commit for the current branch so the
 * compact sidebar Timeline can visually distinguish local branch commits (blue)
 * from base/upstream history (orange), matching VS Code's Source Control Graph.
 */
export async function resolveTimelineBaseCommit(
  repoRoot: string,
  currentBranch: string | null,
  upstream: string | null,
  signal?: AbortSignal,
): Promise<string | null> {
  const candidates: string[] = [];

  // Try remote default branch first (e.g. origin/HEAD -> origin/main)
  const symRes = await runGit(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], {
    cwd: repoRoot,
    signal,
    allowNonZeroExit: true,
  });
  if (symRes.exitCode === 0 && symRes.stdout.trim()) {
    candidates.push(symRes.stdout.trim());
  }

  for (const name of ['origin/main', 'origin/master', 'origin/dev', 'origin/develop', 'main', 'master']) {
    if (!candidates.includes(name)) {
      candidates.push(name);
    }
  }

  const headRef = currentBranch ?? '';
  const isDefaultBranch =
    headRef === 'main' ||
    headRef === 'master' ||
    headRef === 'dev' ||
    headRef === 'develop' ||
    (symRes.exitCode === 0 && symRes.stdout.trim().endsWith(`/${headRef}`));

  // If currently on the default branch itself, use its upstream (unpushed vs pushed)
  if (isDefaultBranch) {
    if (!upstream) return null;
    const mb = await runGit(['merge-base', 'HEAD', upstream], {
      cwd: repoRoot,
      signal,
      allowNonZeroExit: true,
    });
    return mb.exitCode === 0 ? mb.stdout.trim() || null : null;
  }

  // Otherwise find merge-base against the first existing base branch that isn't currentBranch
  for (const ref of candidates) {
    if (ref === headRef || (upstream && ref === upstream)) continue;
    const verify = await runGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], {
      cwd: repoRoot,
      signal,
      allowNonZeroExit: true,
    });
    if (verify.exitCode !== 0) continue;

    const mb = await runGit(['merge-base', 'HEAD', ref], {
      cwd: repoRoot,
      signal,
      allowNonZeroExit: true,
    });
    if (mb.exitCode === 0 && mb.stdout.trim()) {
      return mb.stdout.trim();
    }
  }

  if (upstream) {
    const mb = await runGit(['merge-base', 'HEAD', upstream], {
      cwd: repoRoot,
      signal,
      allowNonZeroExit: true,
    });
    if (mb.exitCode === 0 && mb.stdout.trim()) {
      return mb.stdout.trim();
    }
  }

  return null;
}

export async function getTimelineLogPage(
  repoRoot: string,
  options: HistoryPageOptions & {
    scope: 'auto' | 'all' | 'current' | string;
    upstream?: string | null;
    includeUpstream?: boolean;
  },
): Promise<TimelineLogPageResult> {
  const limit = options.limit ?? 80;
  const revArgs: string[] = [];
  if (options.scope === 'all') {
    revArgs.push('--exclude=refs/gitslate/*', '--all');
  } else if (options.scope === 'auto') {
    revArgs.push('HEAD');
    if (options.includeUpstream && options.upstream) {
      revArgs.push(options.upstream);
    }
  } else if (options.scope === 'current') {
    revArgs.push('HEAD');
  } else {
    revArgs.push(options.scope);
  }

  const parsed = await readHistoryPage(repoRoot, revArgs, limit, options);
  if (!parsed) return { commits: [], hasMore: false };
  const hasMore = parsed.length > limit;
  const sliced = hasMore ? parsed.slice(0, limit) : parsed;
  const dag = computeDagLayout(sliced, false, options.scope === 'all' ? options.tips : undefined, options.pinnedBranches);

  const commits: GitLogCommitRow[] = sliced.map((r, idx) => ({
    ...r,
    relativeTime: formatRelativeChineseTime(r.timestamp),
    dag: dag[idx],
  }));

  return { commits, hasMore };
}
