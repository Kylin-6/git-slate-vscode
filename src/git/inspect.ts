import { tr } from '../shared/i18n.js';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type {
  DisplayStatus,
  FileHistoryItem,
  FileOwnershipAuthor,
  FileOwnershipStats,
  LineHistoryDiffLine,
  LineHistoryEntry,
} from '../shared/protocol.js';
import type { BlameLineInfo } from './blame.js';
import { runGit } from './runner.js';
import { formatDetailRelativeTime, formatExactDateTime } from './timeFormat.js';

function mapStatusChar(raw: string): DisplayStatus {
  const ch = raw[0] ?? 'M';
  if (ch === 'A' || ch === 'D' || ch === 'R' || ch === 'C' || ch === 'M') {
    return ch;
  }
  return 'M';
}

/**
 * Compute per-author code ownership statistics directly from an already-cached
 * blame map (0 extra git calls).
 */
export function computeFileOwnership(blameMap: Map<number, BlameLineInfo>): FileOwnershipStats | null {
  if (blameMap.size === 0) {
    return null;
  }

  let totalLines = 0;
  let committedLines = 0;
  let uncommittedLines = 0;
  const counts = new Map<string, { name: string; lines: number; isUncommitted?: boolean }>();

  for (const info of blameMap.values()) {
    totalLines += 1;
    if (info.isUncommitted) {
      uncommittedLines += 1;
      const key = '__uncommitted__';
      const prev = counts.get(key);
      if (prev) {
        prev.lines += 1;
      } else {
        counts.set(key, { name: tr('未提交'), lines: 1, isUncommitted: true });
      }
    } else {
      committedLines += 1;
      const name = info.author.trim() || tr('未知作者');
      const prev = counts.get(name);
      if (prev) {
        prev.lines += 1;
      } else {
        counts.set(name, { name, lines: 1 });
      }
    }
  }

  const sorted = Array.from(counts.values()).sort((a, b) => {
    if (Boolean(a.isUncommitted) !== Boolean(b.isUncommitted)) {
      return a.isUncommitted ? 1 : -1;
    }
    if (b.lines !== a.lines) {
      return b.lines - a.lines;
    }
    return a.name.localeCompare(b.name);
  });

  const authors: FileOwnershipAuthor[] = sorted.map((entry) => ({
    name: entry.name,
    lines: entry.lines,
    percent: Math.round((entry.lines / totalLines) * 1000) / 10,
    isUncommitted: entry.isUncommitted,
  }));

  return {
    totalLines,
    committedLines,
    uncommittedLines,
    authors,
  };
}

/**
 * Parse output of:
 *   git log --follow --format=%x1e%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%s%x1f --raw --numstat -z -- <relPath>
 */
export function parseFileHistoryOutput(
  raw: string,
  fallbackPath: string,
  now?: Date,
): FileHistoryItem[] {
  if (!raw) {
    return [];
  }

  const chunks = raw.split('\x1e');
  const items: FileHistoryItem[] = [];

  for (const chunk of chunks) {
    if (!chunk) continue;
    const parts = chunk.split('\x1f');
    if (parts.length < 7) continue;

    const [hash, shortHash, author, authorMail, tsStr, subject] = parts;
    if (!hash || hash.length < 7) continue;

    const rest = parts.slice(6).join('\x1f');
    const timestamp = Number.parseInt(tsStr, 10) || 0;

    let status: DisplayStatus = 'M';
    let pathAtCommit = fallbackPath;
    let origPath: string | undefined;
    let additions = 0;
    let deletions = 0;
    let isBinary = false;

    const tokens = rest.split('\0');
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i].replace(/^\r?\n+/, '');
      if (!tok) continue;

      // --raw entry: ":100644 100644 <oid> <oid> <status>"
      if (tok.startsWith(':')) {
        const rawParts = tok.split(/\s+/);
        const statusCode = rawParts[rawParts.length - 1] ?? 'M';
        status = mapStatusChar(statusCode);
        if (status === 'R' || status === 'C') {
          const oldP = tokens[i + 1];
          const newP = tokens[i + 2];
          i += 2;
          if (oldP) origPath = oldP;
          if (newP) pathAtCommit = newP;
        } else {
          const p = tokens[i + 1];
          i += 1;
          if (p) pathAtCommit = p;
        }
        continue;
      }

      // --numstat entry: "<add>\t<del>\t<path>" or "<add>\t<del>\t" followed by NUL oldPath NUL newPath
      const tab1 = tok.indexOf('\t');
      if (tab1 !== -1) {
        const tab2 = tok.indexOf('\t', tab1 + 1);
        if (tab2 !== -1) {
          const addStr = tok.slice(0, tab1);
          const delStr = tok.slice(tab1 + 1, tab2);
          const pathPart = tok.slice(tab2 + 1);

          if (addStr === '-' || delStr === '-') {
            isBinary = true;
          } else {
            additions = Number.parseInt(addStr, 10) || 0;
            deletions = Number.parseInt(delStr, 10) || 0;
          }

          if (pathPart === '') {
            // Rename/copy in --numstat -z: next two tokens are oldPath and newPath
            const oldP = tokens[i + 1];
            const newP = tokens[i + 2];
            i += 2;
            if (oldP && !origPath) origPath = oldP;
            if (newP) pathAtCommit = newP;
          } else if (!pathAtCommit || pathAtCommit === fallbackPath) {
            pathAtCommit = pathPart;
          }
        }
      }
    }

    items.push({
      hash,
      shortHash: shortHash || hash.slice(0, 7),
      author,
      authorMail,
      timestamp,
      relativeTime: formatDetailRelativeTime(timestamp, now),
      exactTime: formatExactDateTime(timestamp),
      subject: subject ?? '',
      status,
      pathAtCommit,
      origPath,
      additions,
      deletions,
      isBinary,
    });
  }

  return items;
}

export interface FileHistoryPageResult {
  items: FileHistoryItem[];
  hasMore: boolean;
}

export async function getFileHistoryPage(
  repoRoot: string,
  relPath: string,
  options: { limit?: number; skip?: number; signal?: AbortSignal; revision?: string } = {},
): Promise<FileHistoryPageResult> {
  const limit = options.limit ?? 50;
  const skip = options.skip ?? 0;

  const format = '%x1e%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%s%x1f';
  const res = await runGit(
    [
      'log',
      '--follow',
      '-M',
      `--max-count=${limit + 1}`,
      `--skip=${skip}`,
      `--format=${format}`,
      '--raw',
      '--numstat',
      '-z',
      ...(options.revision ? [options.revision] : []),
      '--',
      relPath,
    ],
    {
      cwd: repoRoot,
      signal: options.signal,
      allowNonZeroExit: true,
      timeoutMs: 15_000,
    },
  );

  if (res.exitCode !== 0 || !res.stdout) {
    return { items: [], hasMore: false };
  }

  const parsed = parseFileHistoryOutput(res.stdout, relPath);
  const hasMore = parsed.length > limit;
  return {
    items: hasMore ? parsed.slice(0, limit) : parsed,
    hasMore,
  };
}

/**
 * Parse output of:
 *   git log -L <start>,<end>:<relPath> --max-count=15 --format=%x1e%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%s%x1f
 */
export function parseLineHistoryOutput(
  raw: string,
  maxDiffLinesPerCommit = 40,
  now?: Date,
): LineHistoryEntry[] {
  if (!raw) {
    return [];
  }

  const chunks = raw.split('\x1e');
  const entries: LineHistoryEntry[] = [];

  for (const chunk of chunks) {
    if (!chunk) continue;
    const parts = chunk.split('\x1f');
    if (parts.length < 7) continue;

    const [hash, shortHash, author, authorMail, tsStr, subject] = parts;
    if (!hash || hash.length < 7) continue;

    const diffRaw = parts.slice(6).join('\x1f');
    const timestamp = Number.parseInt(tsStr, 10) || 0;
    const diffLines: LineHistoryDiffLine[] = [];

    let inHunk = false;
    for (const line of diffRaw.split(/\r?\n/)) {
      if (diffLines.length >= maxDiffLinesPerCommit) {
        break;
      }
      if (line.startsWith('@@ ')) {
        inHunk = true;
        diffLines.push({ type: 'hunk', text: line });
        continue;
      }
      if (!inHunk) {
        continue;
      }
      if (line.startsWith('diff --git ') || line.startsWith('--- ') || line.startsWith('+++ ')) {
        inHunk = false;
        continue;
      }
      if (line.startsWith('+')) {
        diffLines.push({ type: 'add', text: line });
      } else if (line.startsWith('-')) {
        diffLines.push({ type: 'delete', text: line });
      } else if (line.startsWith(' ')) {
        diffLines.push({ type: 'context', text: line });
      }
    }

    entries.push({
      hash,
      shortHash: shortHash || hash.slice(0, 7),
      author,
      authorMail,
      timestamp,
      relativeTime: formatDetailRelativeTime(timestamp, now),
      exactTime: formatExactDateTime(timestamp),
      subject: subject ?? '',
      diffLines,
    });
  }

  return entries;
}

export async function getLineHistory(
  repoRoot: string,
  relPath: string,
  startLine: number,
  endLine: number,
  options: { limit?: number; signal?: AbortSignal } = {},
): Promise<LineHistoryEntry[]> {
  const limit = options.limit ?? 15;
  const start = Math.max(1, Math.min(startLine, endLine));
  const end = Math.max(start, Math.max(startLine, endLine));

  const format = '%x1e%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%s%x1f';
  const res = await runGit(
    ['log', `-L`, `${start},${end}:${relPath}`, `--max-count=${limit}`, `--format=${format}`],
    {
      cwd: repoRoot,
      signal: options.signal,
      allowNonZeroExit: true,
      timeoutMs: 12_000,
    },
  );

  if (res.exitCode !== 0 || !res.stdout) {
    return [];
  }

  return parseLineHistoryOutput(res.stdout);
}

/**
 * Fetch file contents at a specific commit for read-only snapshot preview or restore.
 */
export async function getFileContentAtCommit(
  repoRoot: string,
  hash: string,
  pathAtCommit: string,
  signal?: AbortSignal,
): Promise<string> {
  const res = await runGit(['show', `${hash}:${pathAtCommit}`], {
    cwd: repoRoot,
    signal,
    maxBuffer: 20 * 1024 * 1024,
  });
  return res.stdout;
}

/**
 * Restore a file in the working tree to its exact contents at `<hash>:<pathAtCommit>`.
 * Uses `git show` + direct write so it works even across file renames cleanly.
 */
export async function restoreFileToCommit(
  repoRoot: string,
  hash: string,
  pathAtCommit: string,
  currentRelPath: string,
): Promise<void> {
  const content = await getFileContentAtCommit(repoRoot, hash, pathAtCommit);
  const absTarget = path.join(repoRoot, currentRelPath);
  await fs.mkdir(path.dirname(absTarget), { recursive: true });
  await fs.writeFile(absTarget, content, 'utf8');
}
