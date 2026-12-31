import { tr } from '../shared/i18n.js';
import {
  isPathInside,
  normalizePathKey,
  relativePosixPathInside,
  tryNativeRealpath,
} from './pathUtils.js';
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

// --incremental reports ranges out of order and emits metadata only once per commit.
export function parseBlameIncremental(raw: string): Map<number, BlameLineInfo> {
  const result = new Map<number, BlameLineInfo>();
  const commits = new Map<string, BlameLineInfo>();
  const lines = raw.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const header = /^([0-9a-f]{40}|[0-9a-f]{64}) \d+ (\d+) (\d+)$/.exec(lines[i]);
    if (!header) continue;

    const [, hash, start, count] = header;
    let info = commits.get(hash);
    if (!info) {
      info = {
        hash,
        shortHash: hash.slice(0, 7),
        author: '',
        authorMail: '',
        authorTime: 0,
        summary: '',
        isUncommitted: /^0+$/.test(hash),
      };
      commits.set(hash, info);
    }

    while (++i < lines.length) {
      const line = lines[i];
      if (line.startsWith('filename ')) break;
      if (line.startsWith('author ')) {
        info.author = line.slice('author '.length);
      } else if (line.startsWith('author-mail ')) {
        info.authorMail = line.slice('author-mail '.length).replace(/^<|>$/g, '');
      } else if (line.startsWith('author-time ')) {
        info.authorTime = Number.parseInt(line.slice('author-time '.length), 10) || 0;
      } else if (line.startsWith('summary ')) {
        info.summary = line.slice('summary '.length);
      }
    }
    if (info.isUncommitted) {
      info.author = tr('你');
      info.summary = tr('未提交的更改');
    }

    const first = Number(start);
    const end = first + Number(count);
    for (let line = first; line < end; line++) {
      result.set(line, info);
    }
  }

  return result;
}

export class BlameCache {
  private readonly cache = new Map<string, Map<number, BlameLineInfo>>();
  private readonly inflight = new Map<string, Promise<Map<number, BlameLineInfo>>>();

  getCachedFile(filePath: string): Map<number, BlameLineInfo> | undefined {
    return this.cache.get(normalizePathKey(filePath));
  }

  invalidateFile(filePath: string): void {
    const key = normalizePathKey(filePath);
    this.cache.delete(key);
    this.inflight.delete(key);
  }

  invalidateRepo(repoRoot: string): void {
    const matchesRepo = (key: string) => {
      if (isPathInside(repoRoot, key)) {
        return true;
      }
      const real = tryNativeRealpath(key);
      return Boolean(real && isPathInside(repoRoot, real));
    };
    for (const key of Array.from(this.cache.keys())) {
      if (matchesRepo(key)) {
        this.cache.delete(key);
      }
    }
    for (const key of Array.from(this.inflight.keys())) {
      if (matchesRepo(key)) {
        this.inflight.delete(key);
      }
    }
  }

  clear(): void {
    this.cache.clear();
    this.inflight.clear();
  }

  loadFile(
    repoRoot: string,
    filePath: string,
    contents?: string | (() => string),
  ): Promise<Map<number, BlameLineInfo>> {
    const key = normalizePathKey(filePath);
    const cached = this.cache.get(key);
    if (cached) {
      return Promise.resolve(cached);
    }

    const existingPromise = this.inflight.get(key);
    if (existingPromise) {
      return existingPromise;
    }

    let relPath = relativePosixPathInside(repoRoot, filePath);
    if (!relPath) {
      const real = tryNativeRealpath(filePath);
      relPath = real ? relativePosixPathInside(repoRoot, real) : null;
    }
    if (!relPath) {
      return Promise.resolve(new Map<number, BlameLineInfo>());
    }

    const args =
      contents !== undefined
        ? ['blame', '--incremental', '--contents', '-', '--', relPath]
        : ['blame', '--incremental', '--', relPath];
    const promise = runGit(args, {
      cwd: repoRoot,
      stdin: typeof contents === 'function' ? contents() : contents,
      timeoutMs: 15_000,
      allowNonZeroExit: true,
    })
      .then((res) => {
        // A save or HEAD change may have started another load for the same path.
        if (this.inflight.get(key) !== promise) return new Map<number, BlameLineInfo>();
        const parsed = parseBlameIncremental(res.exitCode === 0 ? res.stdout : '');
        this.cache.set(key, parsed);
        return parsed;
      })
      .finally(() => {
        if (this.inflight.get(key) === promise) this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }
}
