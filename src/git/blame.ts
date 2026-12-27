import * as path from 'node:path';
import { runGit } from './runner.js';

export interface BlameLineInfo {
  hash: string;
  shortHash: string;
  author: string;
  authorMail: string;
  authorTime: number;
  summary: string;
  isUncommitted: boolean;
}

const ZERO_HASH = '0000000000000000000000000000000000000000';

export function parseBlamePorcelain(raw: string): Map<number, BlameLineInfo> {
  const result = new Map<number, BlameLineInfo>();
  if (!raw) {
    return result;
  }

  const commitMeta = new Map<
    string,
    { author: string; authorMail: string; authorTime: number; summary: string }
  >();

  const lines = raw.split(/\r?\n/);
  let i = 0;

  while (i < lines.length) {
    const header = lines[i];
    if (!header) {
      i += 1;
      continue;
    }

    const match = /^([0-9a-f]{40}) (\d+) (\d+)(?: (\d+))?$/.exec(header);
    if (!match) {
      i += 1;
      continue;
    }

    const hash = match[1];
    const finalLine = Number.parseInt(match[3], 10);
    i += 1;

    let meta = commitMeta.get(hash);
    if (!meta) {
      meta = { author: '', authorMail: '', authorTime: 0, summary: '' };
      commitMeta.set(hash, meta);
    }

    // Consume metadata lines until content line starting with '\t'
    while (i < lines.length) {
      const line = lines[i];
      if (line.startsWith('\t')) {
        i += 1;
        break;
      }
      if (line.startsWith('author ')) {
        meta.author = line.slice('author '.length);
      } else if (line.startsWith('author-mail ')) {
        meta.authorMail = line.slice('author-mail '.length).replace(/^<|>$/g, '');
      } else if (line.startsWith('author-time ')) {
        meta.authorTime = Number.parseInt(line.slice('author-time '.length), 10) || 0;
      } else if (line.startsWith('summary ')) {
        meta.summary = line.slice('summary '.length);
      }
      i += 1;
    }

    const isUncommitted = hash === ZERO_HASH;
    result.set(finalLine, {
      hash,
      shortHash: hash.slice(0, 7),
      author: isUncommitted ? '你' : meta.author,
      authorMail: meta.authorMail,
      authorTime: meta.authorTime,
      summary: isUncommitted ? '未提交的更改' : meta.summary,
      isUncommitted,
    });
  }

  return result;
}

export class BlameCache {
  private readonly cache = new Map<string, Map<number, BlameLineInfo>>();
  private readonly inflight = new Map<string, Promise<Map<number, BlameLineInfo>>>();

  getCachedLine(filePath: string, lineOneBased: number): BlameLineInfo | undefined {
    return this.cache.get(path.resolve(filePath))?.get(lineOneBased);
  }

  hasFile(filePath: string): boolean {
    return this.cache.has(path.resolve(filePath));
  }

  invalidateFile(filePath: string): void {
    const key = path.resolve(filePath);
    this.cache.delete(key);
    this.inflight.delete(key);
  }

  invalidateRepo(repoRoot: string): void {
    const prefix = path.resolve(repoRoot) + path.sep;
    for (const key of Array.from(this.cache.keys())) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
    for (const key of Array.from(this.inflight.keys())) {
      if (key.startsWith(prefix)) {
        this.inflight.delete(key);
      }
    }
  }

  clear(): void {
    this.cache.clear();
    this.inflight.clear();
  }

  async loadFile(
    repoRoot: string,
    filePath: string,
    contents?: string,
  ): Promise<Map<number, BlameLineInfo>> {
    const absPath = path.resolve(filePath);
    const cached = this.cache.get(absPath);
    if (cached) {
      return cached;
    }

    const existingPromise = this.inflight.get(absPath);
    if (existingPromise) {
      return existingPromise;
    }

    const relPath = path.relative(repoRoot, absPath).split(path.sep).join('/');
    const promise = (async () => {
      try {
        const args =
          contents !== undefined
            ? ['blame', '--porcelain', '--contents', '-', '--', relPath]
            : ['blame', '--porcelain', '--', relPath];
        const res = await runGit(args, {
          cwd: repoRoot,
          stdin: contents,
          timeoutMs: 15_000,
          allowNonZeroExit: true,
        });
        if (res.exitCode !== 0) {
          const empty = new Map<number, BlameLineInfo>();
          this.cache.set(absPath, empty);
          return empty;
        }
        const parsed = parseBlamePorcelain(res.stdout);
        this.cache.set(absPath, parsed);
        return parsed;
      } finally {
        this.inflight.delete(absPath);
      }
    })();

    this.inflight.set(absPath, promise);
    return promise;
  }
}
