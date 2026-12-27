import { describe, expect, it } from 'vitest';
import { parseBlamePorcelain } from '../../src/git/blame.js';
import { formatBlameChineseDate, formatRelativeChineseTime } from '../../src/git/timeFormat.js';

describe('parseBlamePorcelain', () => {
  it('parses committed, cached repeated hashes, and uncommitted lines', () => {
    const hashA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const zero = '0000000000000000000000000000000000000000';
    const raw = [
      `${hashA} 1 1 2`,
      'author Kylin',
      'author-mail <kylin@example.com>',
      'author-time 1764201600',
      'summary feat: init motor driver',
      '\tint a = 1;',
      `${hashA} 2 2`,
      '\tint b = 2;',
      `${zero} 3 3 1`,
      'author Not Committed Yet',
      'author-mail <not.committed.yet>',
      'author-time 1764205200',
      'summary Version of file from working tree',
      '\tint c = 3;',
    ].join('\n');

    const map = parseBlamePorcelain(raw);
    expect(map.size).toBe(3);
    expect(map.get(1)).toMatchObject({
      shortHash: 'aaaaaaa',
      author: 'Kylin',
      authorMail: 'kylin@example.com',
      summary: 'feat: init motor driver',
      isUncommitted: false,
    });
    expect(map.get(2)?.author).toBe('Kylin');
    expect(map.get(2)?.summary).toBe('feat: init motor driver');
    expect(map.get(3)).toMatchObject({
      author: '你',
      summary: '未提交的更改',
      isUncommitted: true,
    });
  });
});

describe('timeFormat', () => {
  it('formats Chinese relative and blame dates accurately', () => {
    const now = new Date(2026, 11, 26, 15, 30, 0);
    const todayTs = Math.floor(new Date(2026, 11, 26, 12, 52, 0).getTime() / 1000);
    const yesterdayTs = Math.floor(new Date(2026, 11, 25, 9, 5, 0).getTime() / 1000);
    const sameYearTs = Math.floor(new Date(2026, 10, 27, 18, 50, 0).getTime() / 1000);
    const prevYearTs = Math.floor(new Date(2025, 5, 1, 10, 0, 0).getTime() / 1000);

    expect(formatRelativeChineseTime(todayTs, now)).toBe('今天 12:52');
    expect(formatRelativeChineseTime(yesterdayTs, now)).toBe('昨天 09:05');
    expect(formatRelativeChineseTime(sameYearTs, now)).toBe('11-27 18:50');
    expect(formatRelativeChineseTime(prevYearTs, now)).toBe('2025-06-01');

    expect(formatBlameChineseDate(sameYearTs, now)).toBe('11月27日');
    expect(formatBlameChineseDate(prevYearTs, now)).toBe('2025年6月1日');
  });
});
