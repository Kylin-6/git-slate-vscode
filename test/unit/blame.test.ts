import { describe, expect, it } from 'vitest';
import { parseBlameIncremental } from '../../src/git/blame.js';
import { formatBlameChineseDate, formatRelativeChineseTime } from '../../src/git/timeFormat.js';
import { formatInlineBlameText } from '../../src/shared/blameFormat.js';

describe('parseBlameIncremental', () => {
  it('parses committed, cached repeated hashes, and uncommitted lines', () => {
    const hashA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const zero = '0000000000000000000000000000000000000000';
    const raw = [
      `${hashA} 8 4 2`,
      'author Kylin',
      'author-mail <kylin@example.com>',
      'author-time 1764201600',
      'summary feat: init motor driver',
      'filename test.ts',
      `${hashA} 1 1 2`,
      'previous abc test.ts',
      'filename test.ts',
      `${zero} 3 3 1`,
      'author Not Committed Yet',
      'author-mail <not.committed.yet>',
      'author-time 1764205200',
      'summary Version of file from working tree',
      'filename test.ts',
    ].join('\n');

    const map = parseBlameIncremental(raw);
    expect(map.size).toBe(5);
    expect(map.get(1)).toBe(map.get(5));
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

describe('formatInlineBlameText', () => {
  const sample = {
    shortHash: 'b50089b',
    author: 'Xiao Yuda',
    summary: 'feat(config): migrate config to yaml',
    formattedDate: '12月23日',
    isUncommitted: false,
  };

  it('formats all display presets and respects summary truncation', () => {
    expect(
      formatInlineBlameText(sample, { format: 'full', maxSummaryLength: 64, showUncommitted: true }),
    ).toBe('Xiao Yuda, 12月23日 · feat(config): migrate config to yaml');

    expect(
      formatInlineBlameText(sample, {
        format: 'hashFull',
        maxSummaryLength: 64,
        showUncommitted: true,
      }),
    ).toBe('b50089b · Xiao Yuda, 12月23日 · feat(config): migrate config to yaml');

    expect(
      formatInlineBlameText(sample, {
        format: 'compact',
        maxSummaryLength: 64,
        showUncommitted: true,
      }),
    ).toBe('Xiao Yuda, 12月23日');

    expect(
      formatInlineBlameText(sample, {
        format: 'authorOnly',
        maxSummaryLength: 64,
        showUncommitted: true,
      }),
    ).toBe('Xiao Yuda');

    expect(
      formatInlineBlameText(sample, {
        format: 'summaryOnly',
        maxSummaryLength: 16,
        showUncommitted: true,
      }),
    ).toBe('12月23日 · feat(config): m…');
  });

  it('hides or displays uncommitted lines according to showUncommitted', () => {
    const dirty = { ...sample, isUncommitted: true };
    expect(
      formatInlineBlameText(dirty, { format: 'full', maxSummaryLength: 64, showUncommitted: true }),
    ).toBe('你 · 未提交的更改');
    expect(
      formatInlineBlameText(dirty, { format: 'full', maxSummaryLength: 64, showUncommitted: false }),
    ).toBeNull();
  });
});
