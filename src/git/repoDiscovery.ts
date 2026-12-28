import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { normalizePathKey } from './pathUtils.js';
import { runGit } from './runner.js';

export interface DiscoveredRepo {
  id: string;
  name: string;
  root: string;
  gitDir: string;
  gitCommonDir: string;
}

export async function inspectGitRepo(dirPath: string): Promise<DiscoveredRepo | null> {
  try {
    const res = await runGit(
      ['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir'],
      { cwd: dirPath, timeoutMs: 8000 },
    );
    const lines = res.stdout.trim().split(/\r?\n/);
    if (lines.length < 3) {
      return null;
    }
    const root = path.resolve(lines[0]);
    const gitDir = path.resolve(dirPath, lines[1]);
    const gitCommonDir = path.resolve(dirPath, lines[2]);
    return {
      id: root,
      name: path.basename(root),
      root,
      gitDir,
      gitCommonDir,
    };
  } catch {
    return null;
  }
}

export async function discoverReposInFolders(folderPaths: string[]): Promise<DiscoveredRepo[]> {
  const seen = new Map<string, DiscoveredRepo>();

  for (const folder of folderPaths) {
    const [direct, entries] = await Promise.all([
      inspectGitRepo(folder),
      fs.readdir(folder, { withFileTypes: true }).catch(() => []),
    ]);
    if (direct) seen.set(normalizePathKey(direct.root), direct);

    // Bound filesystem probes and Git processes even for wide workspace roots.
    const children = entries.filter(
      (entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules',
    );
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(8, children.length) }, async () => {
        while (next < children.length) {
          const subPath = path.join(folder, children[next++].name);
          try {
            await fs.access(path.join(subPath, '.git'));
          } catch {
            continue;
          }
          const subRepo = await inspectGitRepo(subPath);
          if (subRepo) seen.set(normalizePathKey(subRepo.root), subRepo);
        }
      }),
    );
  }

  return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
}
