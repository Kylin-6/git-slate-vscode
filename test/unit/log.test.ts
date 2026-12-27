import { describe, expect, it } from 'vitest';
import { parseDecorationRefs, parseGitLogRecords } from '../../src/git/log.js';
import { parseForEachRef, parseTrackShort } from '../../src/git/branch.js';

describe('parseDecorationRefs', () => {
  it('parses full ref decorations accurately including slashed local branches', () => {
    const refs = parseDecorationRefs(
      'HEAD -> refs/heads/main, tag: refs/tags/v1.2.0, refs/remotes/origin/main, refs/remotes/origin/HEAD, refs/heads/feat/dag',
    );
    expect(refs).toEqual([
      { name: 'main', type: 'local', isCurrent: true },
      { name: 'v1.2.0', type: 'tag' },
      { name: 'origin/main', type: 'remote' },
      { name: 'feat/dag', type: 'local' },
    ]);
  });

  it('handles detached HEAD', () => {
    expect(parseDecorationRefs('HEAD, tag: rc1')).toEqual([
      { name: 'HEAD', type: 'head', isCurrent: true },
      { name: 'rc1', type: 'tag' },
    ]);
  });
});

describe('parseGitLogRecords', () => {
  it('parses delimited git log records accurately', () => {
    const rec1 = [
      '1111111111111111111111111111111111111111',
      '1111111',
      '2222222222222222222222222222222222222222 3333333333333333333333333333333333333333',
      'Kylin',
      'kylin@example.com',
      '1764201600',
      'HEAD -> main',
      'merge: feat/ui into main',
    ].join('\x1f');
    const rec2 = [
      '2222222222222222222222222222222222222222',
      '2222222',
      '',
      'Alice',
      'alice@example.com',
      '1764100000',
      '',
      'init: root commit',
    ].join('\x1f');

    const parsed = parseGitLogRecords(`${rec1}\x1e\n${rec2}\x1e`);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      shortHash: '1111111',
      parents: [
        '2222222222222222222222222222222222222222',
        '3333333333333333333333333333333333333333',
      ],
      author: 'Kylin',
      subject: 'merge: feat/ui into main',
    });
    expect(parsed[1].parents).toEqual([]);
  });
});

describe('parseForEachRef & parseTrackShort', () => {
  it('parses ahead/behind tracking counts', () => {
    expect(parseTrackShort('[ahead 3, behind 2]')).toEqual({ ahead: 3, behind: 2 });
    expect(parseTrackShort('[ahead 1]')).toEqual({ ahead: 1, behind: 0 });
    expect(parseTrackShort('')).toEqual({ ahead: 0, behind: 0 });
  });

  it('splits local branches, remote branches, and tags', () => {
    const raw = [
      ['refs/heads/main', 'main', 'aaaa', '*', 'origin/main', '[ahead 2]'].join('\x1f'),
      ['refs/heads/feat/log', 'feat/log', 'bbbb', ' ', '', ''].join('\x1f'),
      ['refs/remotes/origin/main', 'origin/main', 'cccc', ' ', '', ''].join('\x1f'),
      ['refs/remotes/origin/HEAD', 'origin/HEAD', 'cccc', ' ', '', ''].join('\x1f'),
      ['refs/tags/v0.1.0', 'v0.1.0', 'aaaa', ' ', '', ''].join('\x1f'),
    ].join('\n');

    const res = parseForEachRef(raw);
    expect(res.localBranches).toHaveLength(2);
    expect(res.localBranches[0]).toMatchObject({
      name: 'main',
      isCurrent: true,
      ahead: 2,
      behind: 0,
    });
    expect(res.remoteBranches).toHaveLength(1);
    expect(res.remoteBranches[0].name).toBe('origin/main');
    expect(res.tags).toEqual([{ name: 'v0.1.0', commitHash: 'aaaa' }]);
  });
});
