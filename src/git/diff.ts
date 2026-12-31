import { tr } from '../shared/i18n.js';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { CombinedDiffPayload, DiffFile, DiffHunk, DiffLine, DisplayStatus } from '../shared/protocol.js';
import { withTemporaryIndex } from './operations.js';
import { runGit } from './runner.js';

export function parseUnifiedDiff(raw: string, staged: boolean, maxFileSizeKB?: number): DiffFile[] {
  if (!raw.trim()) {
    return [];
  }

  const maxLines = maxFileSizeKB === undefined
    ? Infinity
    : Math.max(1500, Math.round((maxFileSizeKB * 1024) / 80));
  let fileLines = 0;
  const files: DiffFile[] = [];
  let currentFile: DiffFile | null = null;
  let currentHunk: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  let hunkIndex = 0;

  const flushHunk = () => {
    if (currentFile && currentHunk) {
      currentFile.hunks.push(currentHunk);
      currentHunk = null;
    }
  };

  const flushFile = () => {
    flushHunk();
    if (currentFile) {
      files.push(currentFile);
      currentFile = null;
    }
  };

  // Scan in place so a large patch doesn't allocate a second array of every line.
  let cursor = 0;
  while (cursor < raw.length) {
    const newline = raw.indexOf('\n', cursor);
    const end = newline === -1 ? raw.length : newline;
    const line = raw.slice(cursor, newline !== -1 && raw[end - 1] === '\r' ? end - 1 : end);
    cursor = end + 1;

    if (line.startsWith('diff --git ')) {
      flushFile();
      hunkIndex = 0;
      fileLines = 0;
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      const aPath = match ? match[1] : '';
      const bPath = match ? match[2] : '';
      currentFile = {
        path: bPath || aPath,
        origPath: aPath !== bPath ? aPath : undefined,
        status: 'M',
        isBinary: false,
        isTooLarge: false,
        isUntracked: false,
        staged,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      continue;
    }

    if (!currentFile) {
      continue;
    }

    if (currentHunk && !line.startsWith('@@ ') && ++fileLines > maxLines) {
      currentFile.isTooLarge = true;
      currentFile.hunks = [];
      currentHunk = null;
    }
    if (currentFile.isTooLarge) {
      if (line[0] === '+') currentFile.additions++;
      if (line[0] === '-') currentFile.deletions++;
      continue;
    }

    if (line.startsWith('new file mode ')) {
      currentFile.status = 'A';
      continue;
    }
    if (line.startsWith('deleted file mode ')) {
      currentFile.status = 'D';
      continue;
    }
    if (line.startsWith('rename from ')) {
      currentFile.status = 'R';
      currentFile.origPath = line.slice('rename from '.length);
      continue;
    }
    if (line.startsWith('rename to ')) {
      currentFile.status = 'R';
      currentFile.path = line.slice('rename to '.length);
      continue;
    }
    if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      currentFile.isBinary = true;
      continue;
    }

    if (line.startsWith('@@ ')) {
      flushHunk();
      const hunkMatch = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line);
      if (hunkMatch) {
        const oStart = Number.parseInt(hunkMatch[1], 10);
        const oLines = hunkMatch[2] !== undefined ? Number.parseInt(hunkMatch[2], 10) : 1;
        const nStart = Number.parseInt(hunkMatch[3], 10);
        const nLines = hunkMatch[4] !== undefined ? Number.parseInt(hunkMatch[4], 10) : 1;
        oldLine = oStart;
        newLine = nStart;
        currentHunk = {
          id: `${currentFile.path}::${staged ? 'S' : 'W'}::${hunkIndex++}`,
          header: line,
          oldStart: oStart,
          oldLines: oLines,
          newStart: nStart,
          newLines: nLines,
          lines: [],
        };
      }
      continue;
    }

    if (!currentHunk) {
      continue;
    }

    if (line.startsWith('+')) {
      currentFile.additions += 1;
      currentHunk.lines.push({
        type: 'add',
        content: line.slice(1),
        oldLine: null,
        newLine: newLine++,
      });
    } else if (line.startsWith('-')) {
      currentFile.deletions += 1;
      currentHunk.lines.push({
        type: 'delete',
        content: line.slice(1),
        oldLine: oldLine++,
        newLine: null,
      });
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({
        type: 'context',
        content: line.slice(1),
        oldLine: oldLine++,
        newLine: newLine++,
      });
    } else if (line.startsWith('\\ No newline at end of file')) {
      currentHunk.lines.push({
        type: 'noNewline',
        content: line,
        oldLine: null,
        newLine: null,
      });
    }
  }

  flushFile();
  return files;
}

export function buildHunkPatch(file: DiffFile, hunk: DiffHunk): string {
  const oldPath = file.origPath ?? file.path;
  const newPath = file.path;
  const headerLines = [
    `diff --git a/${oldPath} b/${newPath}`,
    `--- a/${oldPath}`,
    `+++ b/${newPath}`,
    `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
  ];

  const bodyLines = hunk.lines.map((l: DiffLine) => {
    if (l.type === 'add') return `+${l.content}`;
    if (l.type === 'delete') return `-${l.content}`;
    if (l.type === 'context') return ` ${l.content}`;
    return l.content;
  });

  return `${headerLines.concat(bodyLines).join('\n')}\n`;
}

async function buildUntrackedDiffFile(
  repoRoot: string,
  relPath: string,
  maxFileSizeKB: number,
): Promise<DiffFile> {
  const fullPath = path.join(repoRoot, relPath);
  const maxBytes = maxFileSizeKB * 1024;
  try {
    const stat = await fs.stat(fullPath);
    if (!stat.isFile()) {
      return {
        path: relPath,
        status: 'U',
        isBinary: false,
        isTooLarge: false,
        isUntracked: true,
        staged: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
    }
    if (stat.size > maxBytes) {
      return {
        path: relPath,
        status: 'U',
        isBinary: false,
        isTooLarge: true,
        sizeKB: Math.round(stat.size / 1024),
        isUntracked: true,
        staged: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
    }

    const buf = await fs.readFile(fullPath);
    const checkLen = Math.min(buf.length, 8192);
    for (let i = 0; i < checkLen; i++) {
      if (buf[i] === 0) {
        return {
          path: relPath,
          status: 'U',
          isBinary: true,
          isTooLarge: false,
          isUntracked: true,
          staged: false,
          additions: 0,
          deletions: 0,
          hunks: [],
        };
      }
    }

    const text = buf.toString('utf8');
    const rawLines = text === '' ? [] : text.replace(/\r\n/g, '\n').split('\n');
    if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
      rawLines.pop();
    }

    const diffLines: DiffLine[] = rawLines.map((content, idx) => ({
      type: 'add',
      content,
      oldLine: null,
      newLine: idx + 1,
    }));

    const hunks: DiffHunk[] =
      diffLines.length > 0
        ? [
            {
              id: `${relPath}::U::0`,
              header: `@@ -0,0 +1,${diffLines.length} @@`,
              oldStart: 0,
              oldLines: 0,
              newStart: 1,
              newLines: diffLines.length,
              lines: diffLines,
            },
          ]
        : [];

    return {
      path: relPath,
      status: 'U',
      isBinary: false,
      isTooLarge: false,
      isUntracked: true,
      staged: false,
      additions: diffLines.length,
      deletions: 0,
      hunks,
    };
  } catch {
    return {
      path: relPath,
      status: 'U',
      isBinary: false,
      isTooLarge: false,
      isUntracked: true,
      staged: false,
      additions: 0,
      deletions: 0,
      hunks: [],
    };
  }
}

export async function getWorkingCombinedDiff(
  repoRoot: string,
  options: {
    stagedOnly?: boolean;
    focusPath?: string;
    defaultLayout?: 'unified' | 'split';
    defaultScope?: 'single' | 'all';
    ignoreWhitespace?: boolean;
    maxFileSizeKB?: number;
    contextLines?: number;
    signal?: AbortSignal;
  } = {},
): Promise<CombinedDiffPayload> {
  const maxFileSizeKB = options.maxFileSizeKB ?? 512;
  const stagedOnly = Boolean(options.stagedOnly);
  const wsArgs = options.ignoreWhitespace ? ['-w'] : [];
  const files: DiffFile[] = [];

  if (stagedOnly) {
    const res = await runGit(['diff', '--cached', '--no-color', `-U${options.contextLines ?? 3}`, ...wsArgs], {
      cwd: repoRoot,
      signal: options.signal,
      allowNonZeroExit: true,
    });
    files.push(...parseUnifiedDiff(res.stdout, true, maxFileSizeKB));
  } else {
    const [untrackedRes, unstagedRes, stagedRes] = await Promise.all([
      runGit(['ls-files', '--others', '--exclude-standard', '-z'], {
        cwd: repoRoot,
        signal: options.signal,
        allowNonZeroExit: true,
      }),
      runGit(['diff', '--no-color', `-U${options.contextLines ?? 3}`, ...wsArgs], {
        cwd: repoRoot,
        signal: options.signal,
        allowNonZeroExit: true,
      }),
      runGit(['diff', '--cached', '--no-color', `-U${options.contextLines ?? 3}`, ...wsArgs], {
        cwd: repoRoot,
        signal: options.signal,
        allowNonZeroExit: true,
      }),
    ]);

    const unstagedFiles = parseUnifiedDiff(unstagedRes.stdout, false, maxFileSizeKB);
    const stagedFiles = parseUnifiedDiff(stagedRes.stdout, true, maxFileSizeKB);

    // Put unstaged first, then staged (so Hunk actions know whether to target index or working tree)
    files.push(...unstagedFiles, ...stagedFiles);

    const untrackedPaths = untrackedRes.stdout.split('\0').filter(Boolean);
    if (untrackedPaths.length > 0) {
      const untrackedDiffs: DiffFile[] = new Array(untrackedPaths.length);
      const concurrency = Math.min(8, untrackedPaths.length);
      let cursor = 0;
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (cursor < untrackedPaths.length) {
            if (options.signal?.aborted) return;
            const idx = cursor++;
            untrackedDiffs[idx] = await buildUntrackedDiffFile(
              repoRoot,
              untrackedPaths[idx],
              maxFileSizeKB,
            );
          }
        }),
      );
      for (const df of untrackedDiffs) {
        if (df) files.push(df);
      }
    }
  }

  let totalAdditions = 0;
  let totalDeletions = 0;
  for (const f of files) {
    totalAdditions += f.additions;
    totalDeletions += f.deletions;
  }

  return {
    repoRoot,
    title: stagedOnly ? tr('合并差异 (已暂存)') : tr('合并差异 (工作区全部更改)'),
    subtitle: tr('{0} 个文件', files.length),
    mode: stagedOnly ? 'staged' : 'working',
    focusPath: options.focusPath,
    defaultLayout: options.defaultLayout ?? 'unified',
    defaultScope: options.defaultScope ?? 'single',
    files,
    totalAdditions,
    totalDeletions,
  };
}

export async function getCommitCombinedDiff(
  repoRoot: string,
  commitHash: string,
  options: {
    focusPath?: string;
    defaultLayout?: 'unified' | 'split';
    defaultScope?: 'single' | 'all';
    ignoreWhitespace?: boolean;
    maxFileSizeKB?: number;
    contextLines?: number;
    signal?: AbortSignal;
  } = {},
): Promise<CombinedDiffPayload> {
  const maxFileSizeKB = options.maxFileSizeKB ?? 512;
  const wsArgs = options.ignoreWhitespace ? ['-w'] : [];
  const result = await runGit(
    ['show', '--format=%h%x00%s%x00%an%x00', '--patch', '--no-color', `-U${options.contextLines ?? 3}`, ...wsArgs, commitHash],
    { cwd: repoRoot, signal: options.signal },
  );
  const [shortHash = commitHash.slice(0, 7), subject = '', author = '', patch = ''] =
    result.stdout.split('\0', 4);
  const files = parseUnifiedDiff(patch, false, maxFileSizeKB);

  let totalAdditions = 0;
  let totalDeletions = 0;
  for (const f of files) {
    totalAdditions += f.additions;
    totalDeletions += f.deletions;
  }

  return {
    repoRoot,
    title: tr('提交差异 {0}', shortHash),
    subtitle: `${subject}${author ? ` · ${author}` : ''}`,
    mode: 'commit',
    commitHash,
    focusPath: options.focusPath,
    defaultLayout: options.defaultLayout ?? 'unified',
    defaultScope: options.defaultScope ?? 'single',
    files,
    totalAdditions,
    totalDeletions,
  };
}

export async function getRangeCombinedDiff(
  repoRoot: string,
  fromHash: string,
  toHash?: string,
  options: {
    workingPaths?: string[];
    focusPath?: string;
    defaultLayout?: 'unified' | 'split';
    defaultScope?: 'single' | 'all';
    ignoreWhitespace?: boolean;
    maxFileSizeKB?: number;
    contextLines?: number;
    signal?: AbortSignal;
  } = {},
): Promise<CombinedDiffPayload> {
  const maxFileSizeKB = options.maxFileSizeKB ?? 512;
  const wsArgs = options.ignoreWhitespace ? ['-w'] : [];
  const diffArgs = toHash
    ? ['diff', '--no-color', `-U${options.contextLines ?? 3}`, ...wsArgs, fromHash, toHash]
    : ['diff', '--no-color', `-U${options.contextLines ?? 3}`, ...wsArgs, fromHash];

  const cwd = repoRoot;
  const { signal, workingPaths } = options;
  const diffRes = workingPaths && !toHash
    ? await withTemporaryIndex(async (env) => {
      if (!workingPaths.length) return { stdout: '' };
      // Compare the shelf's files only, even when they are untracked on this branch.
      const opts = { cwd, signal, env };
      await runGit(['read-tree', fromHash], opts);
      const untracked = await runGit(['ls-files', '--others', '-z', '--', ...workingPaths], opts);
      const allowed = new Set(workingPaths);
      const added = untracked.stdout.split('\0').filter((p) => allowed.has(p));
      if (added.length) await runGit(['add', '-N', '-f', '--', ...added], opts);
      return runGit([...diffArgs, '--no-renames', '--', ...workingPaths], opts);
    })
    : await runGit(diffArgs, { cwd, signal, allowNonZeroExit: true });
  const files = parseUnifiedDiff(diffRes.stdout, false, maxFileSizeKB);

  let totalAdditions = 0;
  let totalDeletions = 0;
  for (const f of files) {
    totalAdditions += f.additions;
    totalDeletions += f.deletions;
  }

  const fromShort = fromHash.slice(0, 7);
  const toShort = toHash ? toHash.slice(0, 7) : tr('工作区');

  return {
    repoRoot,
    title: tr('对比 {0} .. {1}', fromShort, toShort),
    subtitle: tr('{0} 个文件差异', files.length),
    mode: 'range',
    commitHash: fromHash,
    compareToHash: toHash,
    focusPath: options.focusPath,
    defaultLayout: options.defaultLayout ?? 'unified',
    defaultScope: options.defaultScope ?? 'single',
    files,
    totalAdditions,
    totalDeletions,
  };
}

export async function applyHunkAction(
  repoRoot: string,
  file: DiffFile,
  hunk: DiffHunk,
  action: 'stage' | 'unstage' | 'discard',
): Promise<void> {
  const patch = buildHunkPatch(file, hunk);
  if (action === 'stage') {
    await runGit(['apply', '--cached', '--recount', '--whitespace=nowarn'], {
      cwd: repoRoot,
      stdin: patch,
    });
  } else if (action === 'unstage') {
    await runGit(['apply', '--cached', '-R', '--recount', '--whitespace=nowarn'], {
      cwd: repoRoot,
      stdin: patch,
    });
  } else {
    // Discard hunk from working tree
    await runGit(['apply', '-R', '--recount', '--whitespace=nowarn'], {
      cwd: repoRoot,
      stdin: patch,
    });
  }
}

export function buildSelectedLinesPatch(
  file: DiffFile,
  hunk: DiffHunk,
  selectedIndices: number[],
  mode: 'forward' | 'reverse',
): string | null {
  const selected = new Set(selectedIndices);
  if (selected.size === 0) {
    return null;
  }

  const bodyLines: string[] = [];
  let oldCount = 0;
  let newCount = 0;
  let hasChange = false;

  hunk.lines.forEach((line, idx) => {
    if (line.type === 'context') {
      bodyLines.push(` ${line.content}`);
      oldCount += 1;
      newCount += 1;
      return;
    }
    if (line.type === 'noNewline') {
      bodyLines.push(line.content);
      return;
    }

    const isPicked = selected.has(idx);
    if (mode === 'forward') {
      // Staging selected working-tree changes into index
      if (line.type === 'add') {
        if (isPicked) {
          bodyLines.push(`+${line.content}`);
          newCount += 1;
          hasChange = true;
        }
      } else if (line.type === 'delete') {
        if (isPicked) {
          bodyLines.push(`-${line.content}`);
          oldCount += 1;
          hasChange = true;
        } else {
          bodyLines.push(` ${line.content}`);
          oldCount += 1;
          newCount += 1;
        }
      }
    } else {
      // Reverse patch (used with `git apply -R` for unstaging or discarding)
      if (line.type === 'add') {
        if (isPicked) {
          bodyLines.push(`+${line.content}`);
          newCount += 1;
          hasChange = true;
        } else {
          bodyLines.push(` ${line.content}`);
          oldCount += 1;
          newCount += 1;
        }
      } else if (line.type === 'delete') {
        if (isPicked) {
          bodyLines.push(`-${line.content}`);
          oldCount += 1;
          hasChange = true;
        }
      }
    }
  });

  if (!hasChange) {
    return null;
  }

  const oldPath = file.origPath ?? file.path;
  const newPath = file.path;
  const headerLines = [
    `diff --git a/${oldPath} b/${newPath}`,
    `--- a/${oldPath}`,
    `+++ b/${newPath}`,
    `@@ -${hunk.oldStart},${oldCount} +${hunk.newStart},${newCount} @@`,
  ];

  return `${headerLines.concat(bodyLines).join('\n')}\n`;
}

export async function applyLineAction(
  repoRoot: string,
  file: DiffFile,
  hunk: DiffHunk,
  selectedIndices: number[],
  action: 'stage' | 'unstage' | 'discard',
): Promise<void> {
  const mode = action === 'stage' ? 'forward' : 'reverse';
  const patch = buildSelectedLinesPatch(file, hunk, selectedIndices, mode);
  if (!patch) {
    return;
  }
  if (action === 'stage') {
    await runGit(['apply', '--cached', '--recount', '--whitespace=nowarn'], {
      cwd: repoRoot,
      stdin: patch,
    });
  } else if (action === 'unstage') {
    await runGit(['apply', '--cached', '-R', '--recount', '--whitespace=nowarn'], {
      cwd: repoRoot,
      stdin: patch,
    });
  } else {
    await runGit(['apply', '-R', '--recount', '--whitespace=nowarn'], {
      cwd: repoRoot,
      stdin: patch,
    });
  }
}

export type { DisplayStatus };
