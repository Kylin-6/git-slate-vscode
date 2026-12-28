import { describe, expect, it } from 'vitest';
import {
  isPathInside,
  normalizePathKey,
  pathsEqual,
  relativePosixPathInside,
} from '../../src/git/pathUtils.js';
import { toRepoRelativePosixPath } from '../../src/git/ignore.js';

describe('pathUtils cross-platform path normalization', () => {
  it('matches Windows paths regardless of drive letter or directory casing', () => {
    const gitRoot = 'C:\\Users\\Kylin\\Code\\H7_Framework';
    const vscodeFile = 'c:\\Users\\Kylin\\Code\\H7_Framework\\Application\\pid.hpp';
    const siblingRepo = 'c:\\Users\\Kylin\\Code\\H7_Framework2\\Application\\pid.hpp';

    expect(normalizePathKey('C:/Users/Kylin/Code/H7_Framework/', 'win32')).toBe(
      'c:\\users\\kylin\\code\\h7_framework',
    );
    expect(pathsEqual(gitRoot, 'c:\\users\\kylin\\code\\h7_framework\\', 'win32')).toBe(true);
    expect(isPathInside(gitRoot, vscodeFile, 'win32')).toBe(true);
    expect(isPathInside(gitRoot, 'c:\\Users\\Kylin\\Code\\H7_Framework', 'win32')).toBe(true);
    expect(isPathInside(gitRoot, siblingRepo, 'win32')).toBe(false);
    expect(relativePosixPathInside(gitRoot, vscodeFile, 'win32')).toBe('Application/pid.hpp');
  });

  it('handles Windows drive roots, cross-drive paths, UNC paths, and .git exclusion', () => {
    expect(normalizePathKey('C:\\', 'win32')).toBe('c:\\');
    expect(isPathInside('C:\\', 'c:\\repo\\main.cpp', 'win32')).toBe(true);
    expect(relativePosixPathInside('C:\\Repo', 'D:\\Other\\main.cpp', 'win32')).toBeNull();
    expect(
      relativePosixPathInside('\\\\Server\\Share\\Repo', '\\\\server\\share\\repo\\src\\a.ts', 'win32'),
    ).toBe('src/a.ts');
    expect(
      toRepoRelativePosixPath('C:\\Repo', 'c:\\Repo\\.git\\index', 'win32'),
    ).toBeNull();
    expect(
      toRepoRelativePosixPath('C:\\Repo', 'c:\\Repo\\src\\main.cpp', 'win32'),
    ).toBe('src/main.cpp');
  });

  it('preserves case sensitivity on POSIX platforms', () => {
    expect(pathsEqual('/home/dev/Repo', '/home/dev/Repo/', 'linux')).toBe(true);
    expect(pathsEqual('/home/dev/Repo', '/home/dev/repo', 'linux')).toBe(false);
    expect(isPathInside('/home/dev/Repo', '/home/dev/Repo/src/a.ts', 'linux')).toBe(true);
    expect(isPathInside('/home/dev/Repo', '/home/dev/Repo2/src/a.ts', 'linux')).toBe(false);
    expect(relativePosixPathInside('/home/dev/Repo', '/home/dev/Repo/src/a.ts', 'linux')).toBe(
      'src/a.ts',
    );
  });
});
