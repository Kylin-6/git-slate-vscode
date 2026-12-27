import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { DisplayStatus, FileChange } from '../shared/protocol.js';
import { runGit } from './runner.js';

export interface ParsedBranchHeader {
  headOid: string | null;
  branch: string;
  isDetached: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
}

export interface ParsedStatusResult {
  branch: ParsedBranchHeader;
  changes: FileChange[];
  untracked: FileChange[];
}

export interface NumstatEntry {
  additions: number;
  deletions: number;
  isBinary: boolean;
}

function deriveDisplayStatus(x: string, y: string, conflicted: boolean): DisplayStatus {
  if (conflicted) {
    return '!';
  }
  if (x === 'R' || y === 'R') {
    return 'R';
  }
  if (x === 'C' || y === 'C') {
    return 'C';
  }
  if (x === 'A' && y === '.') {
    return 'A';
  }
  if (x === 'D' || y === 'D') {
    return 'D';
  }
  if (x === 'A') {
    return 'A';
  }
  return 'M';
}

export function parsePorcelainV2Z(raw: string): ParsedStatusResult {
  const tokens = raw.split('\0');
  const branch: ParsedBranchHeader = {
    headOid: null,
    branch: 'HEAD',
    isDetached: false,
    upstream: null,
    ahead: 0,
    behind: 0,
  };
  const changes: FileChange[] = [];
  const untracked: FileChange[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) {
      continue;
    }

    if (token.startsWith('# ')) {
      if (token.startsWith('# branch.oid ')) {
        const oid = token.slice('# branch.oid '.length).trim();
        branch.headOid = oid === '(initial)' ? null : oid;
      } else if (token.startsWith('# branch.head ')) {
        const head = token.slice('# branch.head '.length).trim();
        if (head === '(detached)') {
          branch.isDetached = true;
          branch.branch = branch.headOid ? branch.headOid.slice(0, 7) : 'DETACHED';
        } else {
          branch.isDetached = false;
          branch.branch = head;
        }
      } else if (token.startsWith('# branch.upstream ')) {
        branch.upstream = token.slice('# branch.upstream '.length).trim();
      } else if (token.startsWith('# branch.ab ')) {
        const parts = token.slice('# branch.ab '.length).trim().split(/\s+/);
        for (const p of parts) {
          if (p.startsWith('+')) {
            branch.ahead = Number.parseInt(p.slice(1), 10) || 0;
          } else if (p.startsWith('-')) {
            branch.behind = Number.parseInt(p.slice(1), 10) || 0;
          }
        }
      }
      continue;
    }

    if (token.startsWith('? ')) {
      const filePath = token.slice(2);
      untracked.push({
        path: filePath,
        indexStatus: '?',
        workTreeStatus: '?',
        status: 'U',
        untracked: true,
        staged: false,
        unstaged: true,
        conflicted: false,
        additions: 0,
        deletions: 0,
        isBinary: false,
      });
      continue;
    }

    if (token.startsWith('1 ')) {
      // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
      const match = /^1 (.)(.) \S+ \S+ \S+ \S+ \S+ \S+ ([\s\S]+)$/.exec(token);
      if (!match) {
        continue;
      }
      const [, x, y, filePath] = match;
      changes.push({
        path: filePath,
        indexStatus: x,
        workTreeStatus: y,
        status: deriveDisplayStatus(x, y, false),
        untracked: false,
        staged: x !== '.',
        unstaged: y !== '.',
        conflicted: false,
        additions: 0,
        deletions: 0,
        isBinary: false,
      });
      continue;
    }

    if (token.startsWith('2 ')) {
      // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>
      const match = /^2 (.)(.) \S+ \S+ \S+ \S+ \S+ \S+ \S+ ([\s\S]+)$/.exec(token);
      const origPath = tokens[i + 1] ?? '';
      i += 1;
      if (!match) {
        continue;
      }
      const [, x, y, filePath] = match;
      changes.push({
        path: filePath,
        origPath,
        indexStatus: x,
        workTreeStatus: y,
        status: deriveDisplayStatus(x, y, false),
        untracked: false,
        staged: x !== '.',
        unstaged: y !== '.',
        conflicted: false,
        additions: 0,
        deletions: 0,
        isBinary: false,
      });
      continue;
    }

    if (token.startsWith('u ')) {
      // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
      const match = /^u (.)(.) \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ ([\s\S]+)$/.exec(token);
      if (!match) {
        continue;
      }
      const [, x, y, filePath] = match;
      changes.push({
        path: filePath,
        indexStatus: x,
        workTreeStatus: y,
        status: '!',
        untracked: false,
        staged: false,
        unstaged: true,
        conflicted: true,
        additions: 0,
        deletions: 0,
        isBinary: false,
      });
    }
  }

  return { branch, changes, untracked };
}

export function parseNumstatZ(raw: string): Map<string, NumstatEntry> {
  const map = new Map<string, NumstatEntry>();
  if (!raw) {
    return map;
  }

  const tokens = raw.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) {
      continue;
    }
    const firstTab = token.indexOf('\t');
    if (firstTab === -1) {
      continue;
    }
    const secondTab = token.indexOf('\t', firstTab + 1);
    if (secondTab === -1) {
      continue;
    }
    const addStr = token.slice(0, firstTab);
    const delStr = token.slice(firstTab + 1, secondTab);
    let filePath = token.slice(secondTab + 1);

    // Rename/copy entry in -z format: "<add>\t<del>\t\0<origPath>\0<newPath>\0"
    if (filePath === '') {
      const _origPath = tokens[i + 1];
      const newPath = tokens[i + 2];
      i += 2;
      if (!newPath) {
        continue;
      }
      filePath = newPath;
    }

    const isBinary = addStr === '-' || delStr === '-';
    const additions = isBinary ? 0 : Number.parseInt(addStr, 10) || 0;
    const deletions = isBinary ? 0 : Number.parseInt(delStr, 10) || 0;

    const existing = map.get(filePath);
    if (existing) {
      map.set(filePath, {
        additions: existing.additions + additions,
        deletions: existing.deletions + deletions,
        isBinary: existing.isBinary || isBinary,
      });
    } else {
      map.set(filePath, { additions, deletions, isBinary });
    }
  }

  return map;
}

const MAX_UNTRACKED_COUNT_BYTES = 512 * 1024;

async function countUntrackedFileLines(
  repoRoot: string,
  relPath: string,
): Promise<{ lines: number; isBinary: boolean }> {
  const fullPath = path.join(repoRoot, relPath);
  let handle: fs.FileHandle | undefined;
  try {
    const stat = await fs.stat(fullPath);
    if (!stat.isFile()) {
      return { lines: 0, isBinary: false };
    }
    if (stat.size === 0) {
      return { lines: 0, isBinary: false };
    }
    if (stat.size > MAX_UNTRACKED_COUNT_BYTES) {
      return { lines: 0, isBinary: true };
    }
    handle = await fs.open(fullPath, 'r');
    const buf = Buffer.allocUnsafe(stat.size);
    const { bytesRead } = await handle.read(buf, 0, stat.size, 0);
    const slice = buf.subarray(0, bytesRead);

    // Check first 8KB for NUL byte to detect binary
    const checkLen = Math.min(bytesRead, 8192);
    for (let i = 0; i < checkLen; i++) {
      if (slice[i] === 0) {
        return { lines: 0, isBinary: true };
      }
    }

    let newlines = 0;
    for (let i = 0; i < bytesRead; i++) {
      if (slice[i] === 10) {
        newlines += 1;
      }
    }
    // Count trailing non-newline line
    const totalLines = slice[bytesRead - 1] === 10 ? newlines : newlines + 1;
    return { lines: totalLines, isBinary: false };
  } catch {
    return { lines: 0, isBinary: false };
  } finally {
    if (handle) {
      await handle.close();
    }
  }
}

export async function getRepoStatus(
  repoRoot: string,
  signal?: AbortSignal,
): Promise<ParsedStatusResult & { totalAdditions: number; totalDeletions: number }> {
  const statusRes = await runGit(
    ['--no-optional-locks', 'status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'],
    { cwd: repoRoot, signal },
  );
  const parsed = parsePorcelainV2Z(statusRes.stdout);

  // Batch fetch numstat for tracked files
  let numstatMap = new Map<string, NumstatEntry>();
  if (parsed.changes.length > 0) {
    if (parsed.branch.headOid) {
      const diffRes = await runGit(['diff', 'HEAD', '--numstat', '-z'], {
        cwd: repoRoot,
        signal,
        allowNonZeroExit: true,
      });
      numstatMap = parseNumstatZ(diffRes.stdout);
    } else {
      const [cachedRes, wtRes] = await Promise.all([
        runGit(['diff', '--cached', '--numstat', '-z'], {
          cwd: repoRoot,
          signal,
          allowNonZeroExit: true,
        }),
        runGit(['diff', '--numstat', '-z'], {
          cwd: repoRoot,
          signal,
          allowNonZeroExit: true,
        }),
      ]);
      numstatMap = parseNumstatZ(cachedRes.stdout);
      const wtMap = parseNumstatZ(wtRes.stdout);
      for (const [k, v] of wtMap) {
        const prev = numstatMap.get(k);
        numstatMap.set(k, {
          additions: (prev?.additions ?? 0) + v.additions,
          deletions: (prev?.deletions ?? 0) + v.deletions,
          isBinary: Boolean(prev?.isBinary || v.isBinary),
        });
      }
    }
  }

  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const ch of parsed.changes) {
    const stat = numstatMap.get(ch.path);
    if (stat) {
      ch.additions = stat.additions;
      ch.deletions = stat.deletions;
      ch.isBinary = stat.isBinary;
      totalAdditions += stat.additions;
      totalDeletions += stat.deletions;
    }
  }

  // Count untracked lines with bounded concurrency (max 16)
  if (parsed.untracked.length > 0) {
    const concurrency = 16;
    let idx = 0;
    const workers = Array.from({ length: Math.min(concurrency, parsed.untracked.length) }, async () => {
      while (idx < parsed.untracked.length) {
        signal?.throwIfAborted();
        const current = parsed.untracked[idx++];
        const counted = await countUntrackedFileLines(repoRoot, current.path);
        current.additions = counted.lines;
        current.deletions = 0;
        current.isBinary = counted.isBinary;
        totalAdditions += counted.lines;
      }
    });
    await Promise.all(workers);
  }

  return {
    ...parsed,
    totalAdditions,
    totalDeletions,
  };
}
