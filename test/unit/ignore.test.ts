import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runGit } from '../../src/git/runner.js';
import { hasNonIgnoredPaths, toRepoRelativePosixPath } from '../../src/git/ignore.js';

const tempDirs: string[] = [];

async function createTempRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gitslate-ignore-'));
  tempDirs.push(dir);
  await runGit(['init'], { cwd: dir });
  await runGit(['config', 'user.name', 'Test User'], { cwd: dir });
  await runGit(['config', 'user.email', 'test@example.com'], { cwd: dir });
  await fs.writeFile(path.join(dir, '.gitignore'), 'build/\n*.o\nforce_tracked.log\n');
  await fs.mkdir(path.join(dir, 'src'), { recursive: true });
  await fs.mkdir(path.join(dir, 'build'), { recursive: true });
  await fs.writeFile(path.join(dir, 'src', 'main.ts'), 'export const x = 1;\n');
  await fs.writeFile(path.join(dir, 'force_tracked.log'), 'tracked\n');
  await runGit(['add', '.gitignore', 'src/main.ts'], { cwd: dir });
  await runGit(['add', '-f', 'force_tracked.log'], { cwd: dir });
  await runGit(['commit', '-m', 'init'], { cwd: dir });
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('toRepoRelativePosixPath', () => {
  it('normalizes valid working tree paths and filters .git or external paths', () => {
    const root = path.resolve('/workspace/demo');
    expect(toRepoRelativePosixPath(root, path.join(root, 'src', 'app.ts'))).toBe('src/app.ts');
    expect(toRepoRelativePosixPath(root, root)).toBeNull();
    expect(toRepoRelativePosixPath(root, path.join(root, '.git'))).toBeNull();
    expect(toRepoRelativePosixPath(root, path.join(root, '.git', 'index'))).toBeNull();
    expect(toRepoRelativePosixPath(root, path.resolve('/workspace/other/a.ts'))).toBeNull();
  });
});

describe('hasNonIgnoredPaths', () => {
  it('skips purely ignored build artifacts and detects non-ignored, tracked, and CJK paths', async () => {
    const repo = await createTempRepo();
    await fs.writeFile(path.join(repo, 'build', 'app.o'), 'bin');
    await fs.writeFile(path.join(repo, 'src', 'new.ts'), 'export const y = 2;\n');

    expect(await hasNonIgnoredPaths(repo, [])).toBe(false);
    expect(await hasNonIgnoredPaths(repo, ['build/app.o', 'build/deleted.o'])).toBe(false);
    expect(await hasNonIgnoredPaths(repo, ['build/app.o', 'src/new.ts'])).toBe(true);
    expect(await hasNonIgnoredPaths(repo, ['force_tracked.log'])).toBe(true);
    expect(await hasNonIgnoredPaths(repo, ['.gitignore'])).toBe(true);
    expect(await hasNonIgnoredPaths(repo, ['文档/测试 文件.txt'])).toBe(true);
  });
});
