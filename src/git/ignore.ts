import * as path from 'node:path';
import { runGit } from './runner.js';

const MAX_CHECK_IGNORE_BATCH = 200;

/**
 * Converts an absolute filesystem path to a repo-relative POSIX path suitable
 * for git pathspecs, returning null for paths outside the repo or inside `.git`.
 */
export function toRepoRelativePosixPath(repoRoot: string, filePath: string): string | null {
  const rel = path.relative(path.resolve(repoRoot), path.resolve(filePath));
  if (!rel || rel === '.' || rel === '..' || rel.startsWith(`..${path.sep}`)) {
    return null;
  }
  const posix = rel.split(path.sep).join('/');
  if (posix === '.git' || posix.startsWith('.git/')) {
    return null;
  }
  return posix;
}

/**
 * Returns true if at least one repo-relative path in `relativePaths` is NOT ignored
 * by git (including tracked files that match a .gitignore rule). Fails open on errors
 * so genuine changes are never missed.
 */
export async function hasNonIgnoredPaths(
  repoRoot: string,
  relativePaths: readonly string[],
  signal?: AbortSignal,
): Promise<boolean> {
  const unique = Array.from(new Set(relativePaths.filter(Boolean)));
  if (unique.length === 0) {
    return false;
  }

  // Changes to .gitignore rules themselves can alter the status of existing files.
  if (unique.some((p) => p === '.gitignore' || p.endsWith('/.gitignore'))) {
    return true;
  }

  if (unique.length > MAX_CHECK_IGNORE_BATCH) {
    return true;
  }

  try {
    const res = await runGit(['--no-optional-locks', 'check-ignore', '--stdin', '-z'], {
      cwd: repoRoot,
      stdin: `${unique.join('\0')}\0`,
      allowNonZeroExit: true,
      signal,
      timeoutMs: 3000,
    });

    // Exit code 1 means none of the provided paths are ignored.
    if (res.exitCode === 1) {
      return true;
    }

    if (res.exitCode !== 0) {
      return true;
    }

    const ignored = new Set(res.stdout.split('\0').filter(Boolean));
    return unique.some((p) => !ignored.has(p));
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' || signal?.aborted) {
      return false;
    }
    return true;
  }
}
