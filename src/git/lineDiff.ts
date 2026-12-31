import { parseUnifiedDiff } from './diff.js';
import { runGit } from './runner.js';
import { computeWordDiff } from '../shared/wordDiff.js';

export function lineExcerpt(patch: string, line: number, fileName?: string) {
  const files = parseUnifiedDiff(patch, false, 1024);
  const file = files.find((f) => f.path === fileName) ?? (files.length === 1 ? files[0] : undefined);
  const hunk = file?.hunks.find((h) => h.newStart <= line && line < h.newStart + h.newLines);
  if (!hunk) return;
  const lines = hunk.lines;
  const i = lines.findIndex((l) => l.newLine === line && l.type === 'add');
  if (i < 0) return;
  let first = i;
  while (first > 0 && lines[first - 1].type === 'add') first--;
  let old = first;
  while (old > 0 && lines[old - 1].type === 'delete') old--;
  const pair = old + i - first;
  const before = pair < first ? lines[pair].content : undefined;
  const after = lines[i].content.slice(0, 240);
  if (before === undefined) return { snippet: '+' + after };
  const previous = before.slice(0, 240);
  return { snippet: `-${previous}\n+${after}`, words: computeWordDiff(previous, after) };
}

// Resolve the original line number and path only when hovered, including across renames.
export async function readLineDiff(root: string, rel: string, line: number, signal: AbortSignal, contents?: string) {
  const opts = { cwd: root, signal, timeoutMs: 5000, maxBuffer: 2 * 1024 * 1024 };
  const args = contents === undefined ? [] : ['--contents', '-'];
  const blame = await runGit(['blame', '--porcelain', '-L', `${line},${line}`, ...args, '--', rel], {
    ...opts, stdin: contents,
  });
  const header = /^([a-f0-9]+) (\d+) /.exec(blame.stdout);
  const file = /^filename (.+)$/m.exec(blame.stdout)?.[1];
  if (!header || !file) return;
  const hash = header[1];
  const working = /^0+$/.test(hash);
  const flags = ['--no-color', '--no-ext-diff', '--no-textconv', '-U2'];
  const previous = /^previous ([a-f0-9]+) (.+)$/m.exec(blame.stdout);
  const commands = working
    ? ['diff', ...flags, 'HEAD', '--', rel]
    : previous
      ? ['diff', ...flags, '-M', previous[1], hash, '--', previous[2], file]
      : ['show', ...flags, '--format=', hash, '--', file];
  const patch = contents !== undefined && working
    ? await runGit(['diff', '--no-index', ...flags, '--', rel, '-'], {
        ...opts, stdin: contents, allowNonZeroExit: true,
      })
    : await runGit(['--literal-pathspecs', ...commands], opts);
  const excerpt = lineExcerpt(patch.stdout, working ? line : Number(header[2]), file);
  if (excerpt) return { ...excerpt, hash, file, working };
}
