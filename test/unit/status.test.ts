import { describe, expect, it } from 'vitest';
import { parseNumstatZ, parsePorcelainV2Z } from '../../src/git/status.js';

describe('parsePorcelainV2Z', () => {
  it('parses branch metadata, tracked changes, renames, conflicts, and Chinese paths', () => {
    const raw = [
      '# branch.oid 1234567890abcdef1234567890abcdef12345678',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +3 -1',
      '1 .M N... 100644 100644 100644 aaaa bbbb src/控制/电机.c',
      '2 R. N... 100644 100644 100644 aaaa bbbb R100 src/new name.ts',
      'src/old name.ts',
      'u UU N... 100644 100644 100644 100644 aaaa bbbb cccc conflict.h',
      '? notes/未跟踪 文件.md',
      '',
    ].join('\0');

    const res = parsePorcelainV2Z(raw);
    expect(res.branch).toEqual({
      headOid: '1234567890abcdef1234567890abcdef12345678',
      branch: 'main',
      isDetached: false,
      upstream: 'origin/main',
      ahead: 3,
      behind: 1,
    });

    expect(res.changes).toHaveLength(3);
    expect(res.changes[0]).toMatchObject({
      path: 'src/控制/电机.c',
      status: 'M',
      staged: false,
      unstaged: true,
    });
    expect(res.changes[1]).toMatchObject({
      path: 'src/new name.ts',
      origPath: 'src/old name.ts',
      status: 'R',
      staged: true,
      unstaged: false,
    });
    expect(res.changes[2]).toMatchObject({
      path: 'conflict.h',
      status: '!',
      conflicted: true,
    });

    expect(res.untracked).toHaveLength(1);
    expect(res.untracked[0]).toMatchObject({
      path: 'notes/未跟踪 文件.md',
      status: 'U',
      untracked: true,
    });
  });

  it('handles detached HEAD and initial repository', () => {
    const raw = ['# branch.oid (initial)', '# branch.head (detached)', ''].join('\0');
    const res = parsePorcelainV2Z(raw);
    expect(res.branch.headOid).toBeNull();
    expect(res.branch.isDetached).toBe(true);
    expect(res.branch.branch).toBe('DETACHED');
  });
});

describe('parseNumstatZ', () => {
  it('parses normal, binary, and renamed -z entries', () => {
    const raw = [
      '12\t4\tsrc/app.ts',
      '-\t-\tassets/logo.png',
      '5\t2\t',
      'src/old.ts',
      'src/new.ts',
      '',
    ].join('\0');

    const map = parseNumstatZ(raw);
    expect(map.get('src/app.ts')).toEqual({ additions: 12, deletions: 4, isBinary: false });
    expect(map.get('assets/logo.png')).toEqual({ additions: 0, deletions: 0, isBinary: true });
    expect(map.get('src/new.ts')).toEqual({ additions: 5, deletions: 2, isBinary: false });
  });
});
