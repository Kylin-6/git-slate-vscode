import { describe, expect, it } from 'vitest';
import type { BlameLineInfo } from '../../src/git/blame.js';
import {
  computeFileOwnership,
  parseFileHistoryOutput,
  parseLineHistoryOutput,
} from '../../src/git/inspect.js';

describe('computeFileOwnership', () => {
  it('returns null for empty blame map', () => {
    expect(computeFileOwnership(new Map())).toBeNull();
  });

  it('aggregates author line counts, sorts by line count, and places uncommitted last', () => {
    const map = new Map<number, BlameLineInfo>();
    const mk = (author: string, isUncommitted = false): BlameLineInfo => ({
      hash: isUncommitted ? '0'.repeat(40) : 'a'.repeat(40),
      shortHash: isUncommitted ? '0000000' : 'aaaaaaa',
      author,
      authorMail: '',
      authorTime: 1764201600,
      summary: 'test',
      isUncommitted,
    });

    map.set(1, mk('Alice'));
    map.set(2, mk('Alice'));
    map.set(3, mk('Alice'));
    map.set(4, mk('Bob'));
    map.set(5, mk('你', true));

    const stats = computeFileOwnership(map);
    expect(stats).not.toBeNull();
    expect(stats!.totalLines).toBe(5);
    expect(stats!.committedLines).toBe(4);
    expect(stats!.uncommittedLines).toBe(1);
    expect(stats!.authors).toEqual([
      { name: 'Alice', lines: 3, percent: 60, isUncommitted: undefined },
      { name: 'Bob', lines: 1, percent: 20, isUncommitted: undefined },
      { name: '未提交', lines: 1, percent: 20, isUncommitted: true },
    ]);
  });
});

describe('parseFileHistoryOutput', () => {
  it('parses modified, renamed, binary, and added commits with per-file +N -M', () => {
    const now = new Date(2026, 11, 31, 14, 0, 0);
    const ts1 = Math.floor(new Date(2026, 11, 31, 13, 30, 0).getTime() / 1000);
    const ts2 = Math.floor(new Date(2026, 11, 30, 10, 0, 0).getTime() / 1000);
    const ts3 = Math.floor(new Date(2026, 11, 29, 8, 0, 0).getTime() / 1000);

    const raw =
      `\x1e${'1'.repeat(40)}\x1f1111111\x1fXiao Yuda\x1fa@b.c\x1f${ts1}\x1ffeat: tune pid\x1f\x00\n` +
      `:100644 100644 aaa bbb M\x00src/chassis.hpp\x0012\t4\tsrc/chassis.hpp\x00` +
      `\x1e${'2'.repeat(40)}\x1f2222222\x1fXiao Yuda\x1fa@b.c\x1f${ts2}\x1frefactor: rename header\x1f\x00\n` +
      `:100644 100644 111 222 R095\x00src/old_chassis.h\x00src/chassis.hpp\x003\t1\t\x00src/old_chassis.h\x00src/chassis.hpp\x00` +
      `\x1e${'3'.repeat(40)}\x1f3333333\x1fBob\x1fb@b.c\x1f${ts3}\x1fchore: add binary\x1f\x00\n` +
      `:000000 100644 000 333 A\x00src/old_chassis.h\x00-\t-\tsrc/old_chassis.h\x00`;

    const items = parseFileHistoryOutput(raw, 'src/chassis.hpp', now);
    expect(items).toHaveLength(3);

    expect(items[0]).toMatchObject({
      shortHash: '1111111',
      status: 'M',
      pathAtCommit: 'src/chassis.hpp',
      additions: 12,
      deletions: 4,
      isBinary: false,
      relativeTime: '30 分钟前',
    });

    expect(items[1]).toMatchObject({
      shortHash: '2222222',
      status: 'R',
      origPath: 'src/old_chassis.h',
      pathAtCommit: 'src/chassis.hpp',
      additions: 3,
      deletions: 1,
      isBinary: false,
    });

    expect(items[2]).toMatchObject({
      shortHash: '3333333',
      status: 'A',
      pathAtCommit: 'src/old_chassis.h',
      isBinary: true,
    });
  });
});

describe('parseLineHistoryOutput', () => {
  it('parses git log -L commits and caps diff lines cleanly', () => {
    const now = new Date(2026, 11, 31, 14, 0, 0);
    const ts = Math.floor(new Date(2026, 11, 31, 12, 0, 0).getTime() / 1000);
    const raw =
      `\x1e${'a'.repeat(40)}\x1faaaaaaa\x1fXiao Yuda\x1fa@b.c\x1f${ts}\x1ffeat: update kp\x1f\n\n` +
      `diff --git a/chassis.hpp b/chassis.hpp\n` +
      `index 111..222 100644\n` +
      `--- a/chassis.hpp\n` +
      `+++ b/chassis.hpp\n` +
      `@@ -52,3 +52,3 @@\n` +
      ` ChassisPidConfig wheel_speed_pid{\n` +
      `-  .kp = 0.4f,\n` +
      `+  .kp = 0.5f,\n`;

    const entries = parseLineHistoryOutput(raw, 40, now);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      shortHash: 'aaaaaaa',
      author: 'Xiao Yuda',
      subject: 'feat: update kp',
      relativeTime: '2 小时前',
    });
    expect(entries[0].diffLines).toEqual([
      { type: 'hunk', text: '@@ -52,3 +52,3 @@' },
      { type: 'context', text: ' ChassisPidConfig wheel_speed_pid{' },
      { type: 'delete', text: '-  .kp = 0.4f,' },
      { type: 'add', text: '+  .kp = 0.5f,' },
    ]);
  });
});
