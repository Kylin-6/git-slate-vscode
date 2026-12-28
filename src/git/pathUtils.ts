import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Produces a canonical comparison key for a filesystem path.
 * On Windows, resolves with win32 semantics, strips redundant trailing
 * separators (preserving roots such as `c:\` and UNC roots), and lowercases
 * so drive-letter / NTFS casing differences (`C:\...` from git vs `c:\...`
 * from VS Code `Uri.fsPath`) never break equality or containment checks.
 */
export function normalizePathKey(
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const sep = platform === 'win32' ? '\\' : '/';
  const resolved = pathApi.resolve(filePath);
  const root = pathApi.parse(resolved).root;
  let trimmed = resolved;
  while (trimmed.length > root.length && trimmed.endsWith(sep)) {
    trimmed = trimmed.slice(0, -1);
  }
  return platform === 'win32' ? trimmed.toLowerCase() : trimmed;
}

export function pathsEqual(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return normalizePathKey(a, platform) === normalizePathKey(b, platform);
}

/**
 * Returns true if `childPath` equals `parentPath` or resides inside it.
 */
export function isPathInside(
  parentPath: string,
  childPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const parentKey = normalizePathKey(parentPath, platform);
  const childKey = normalizePathKey(childPath, platform);
  if (childKey === parentKey) {
    return true;
  }
  const sep = platform === 'win32' ? '\\' : '/';
  const prefix = parentKey.endsWith(sep) ? parentKey : `${parentKey}${sep}`;
  return childKey.startsWith(prefix);
}

/**
 * Computes a POSIX-style relative path from `parentPath` to `childPath`,
 * returning null if `childPath` is outside `parentPath` (including across
 * different Windows drive letters) or equal to `parentPath`.
 */
export function relativePosixPathInside(
  parentPath: string,
  childPath: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (!isPathInside(parentPath, childPath, platform)) {
    return null;
  }
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const rel = pathApi.relative(pathApi.resolve(parentPath), pathApi.resolve(childPath));
  if (
    !rel ||
    rel === '.' ||
    rel === '..' ||
    rel.startsWith(`..${pathApi.sep}`) ||
    pathApi.isAbsolute(rel)
  ) {
    return null;
  }
  return rel.split(pathApi.sep).join('/');
}

/**
 * Resolves symlinks and OS-canonical path casing (e.g. macOS APFS casing via
 * Darwin `F_GETPATH` and Windows drive/NTFS casing) when available on disk.
 */
export function tryNativeRealpath(filePath: string): string | null {
  try {
    const fn = fs.realpathSync.native ?? fs.realpathSync;
    return fn(filePath);
  } catch {
    return null;
  }
}
