import { describe, expect, it } from 'vitest';
import { fileUrl, parseRemote, referenceUrl } from '../../src/git/links.js';
import { wrapCommitMessage } from '../../src/shared/commitMessage.js';
import { compileAutoLinks, customReferenceUrl, findReferences, parseAutoLink, referencePattern } from '../../src/shared/references.js';
import { foldFixups, planError, type RebaseStep } from '../../src/shared/rebase.js';

describe('remote links', () => {
  it('recognizes GitHub, GitLab and Gitee references without including credentials', () => {
    const github = parseRemote('https://user:token@github.com/group/name.git')!;
    expect(referenceUrl(github, 'PR #42')).toBe('https://github.com/group/name/pull/42');
    expect(referenceUrl(github, '#42')).toBe('https://github.com/group/name/issues/42');
    expect(fileUrl(github, 'main', 'src/a #1.js', 2, 5))
      .toBe('https://github.com/group/name/blob/main/src/a%20%231.js#L2-L5');
    const gitlab = parseRemote('git@gitlab.com:org/sub/name.git')!;
    expect(referenceUrl(gitlab, '!5')).toBe('https://gitlab.com/org/sub/name/-/merge_requests/5');
    expect(fileUrl(gitlab, 'dev', '代码', 1, 2)).toMatch(/\/-\/blob\/dev\/%E4%BB%A3%E7%A0%81#L1-2$/);
    const gitee = parseRemote('ssh://git@gitee.com/group/name.git')!;
    expect(referenceUrl(gitee, 'PR #12')).toBe('https://gitee.com/group/name/pulls/12');
    expect('PR #2 and #3, !5'.match(referencePattern)).toEqual(['PR #2', '#3', '!5']);
  });

  it('recognizes bounded ticket expressions, retains built-ins and encodes captures', () => {
    const rules = compileAutoLinks([
      '([A-Z]+)-(\\d+) => https://tickets.example.org/$1/$2',
      'BUG#(\\d+) => https://issues.example.org/?id=$0',
    ]);
    const refs = findReferences('fix: TASK-13, BUG#5, PR #12 and #101', rules);
    expect(refs.map((r) => r.text)).toEqual(['TASK-13', 'BUG#5', 'PR #12', '#101']);
    expect(refs[0].url).toBe('https://tickets.example.org/TASK/13');
    expect(customReferenceUrl(rules, refs[1].text)).toBe('https://issues.example.org/?id=BUG%235');
    expect(customReferenceUrl(rules, 'bad TASK-13')).toBeUndefined();
    expect(parseAutoLink('([A-Z]+)+ => https://example.org/$1')).toBeUndefined();
    expect(parseAutoLink('X-(\\d+) => command:open?$1')).toBeUndefined();
    expect(parseAutoLink('X-(\\d+) => https://$1.bad.example/test')).toBeUndefined();
    expect(parseAutoLink('X-(\\d+) => https://ok.example/$2')).toBeUndefined();
    expect(parseAutoLink('X-[ => https://ok.example/$0')).toBeUndefined();
  });

  it('avoids incomplete Unicode tokens at the auto-link scan limit', () => {
    const rules = compileAutoLinks(['TASK-(.+) => https://example.org/$1']);
    const text = ' '.repeat(16_378) + 'TASK-🚀';
    expect(findReferences(text, rules)).toEqual([]);
    expect(customReferenceUrl(rules, 'TASK-\ud83d')).toBeUndefined();
    expect(customReferenceUrl(rules, 'TASK-🚀')).toBe('https://example.org/%F0%9F%9A%80');
  });

  it('does not open arbitrary URLs from commit text', () => {
    expect(parseRemote('git@github.com.attacker.test:org/repo.git')).toBeUndefined();
    expect(parseRemote('file:///tmp/repo')).toBeUndefined();
    expect(() => referenceUrl(parseRemote('git@github.com:org/repo.git')!, '#42/../../')).toThrow();
  });
});

describe('commit body wrapping', () => {
  it('wraps Chinese and English while preserving subjects, trailers, manual breaks, URLs and fenced code', () => {
    const text = [
      'feat: this subject is longer than 20 columns', '', 'one two three four five six',
      '一二三四五六七八九十零一二', 'https://example.com/path/to/file',
      '```', 'this line belongs to a code block', '```', '', 'Signed-off-by: Contributor <person@example.org>',
    ].join('\n');
    expect(wrapCommitMessage(text, 0)).toBe(text);
    const wrapped = wrapCommitMessage(text, 20);
    expect(wrapped).toBe(text.replace('four five', 'four\nfive').replace('十零', '十\n零'));
    expect(wrapCommitMessage(wrapped, 20)).toBe(wrapped);
  });
});

describe('rebase editor', () => {
  const steps = (messages: string[]): RebaseStep[] =>
    messages.map((message, i) => ({ hash: String(i), message, action: 'pick' }));
  it('keeps ambiguous targets for manual placement and groups consecutive fixups', () => {
    const ambiguous = steps(['a', 'a', 'fixup! a']);
    expect(foldFixups(ambiguous)).toEqual(ambiguous);
    const grouped = foldFixups(steps(['a', 'b', 'fixup! a', 'squash! a']));
    expect(grouped.map((s) => s.hash)).toEqual(['0', '2', '3', '1']);
    expect(grouped.map((s) => s.action)).toEqual(['pick', 'fixup', 'squash', 'pick']);
  });
  it('rejects invalid or empty plans', () => {
    const [first, next] = steps(['a', 'b']);
    expect(planError([{ ...first, action: 'drop' }, { ...next, action: 'fixup' }])).toBeTruthy();
    expect(planError([{ ...first, action: 'drop' }])).toBeTruthy();
    expect(planError([{ ...first, action: 'reword', message: ' ' }])).toBeTruthy();
    expect(planError([first, { ...next, action: 'squash' }])).toBeUndefined();
  });
});
