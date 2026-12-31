import { afterEach, describe, expect, it } from 'vitest';
import { formatDetailRelativeTime } from '../../src/git/timeFormat.js';
import { setLanguage, tr } from '../../src/shared/i18n.js';
import messages from '../../src/shared/messages.en.json';

afterEach(() => setLanguage('zh-cn'));

describe('localization', () => {
  it('keeps dynamic values and command links intact in every English message', () => {
    const slots = (s: string) => s.match(/\{\d+\}/g)?.sort() ?? [];
    const commands = (s: string) => s.match(/command:[^ )]+/g)?.sort() ?? [];
    for (const [source, translated] of Object.entries(messages)) {
      expect(translated.trim(), source).toBeTruthy();
      expect(slots(translated), source).toEqual(slots(source));
      expect(commands(translated), source).toEqual(commands(source));
      for (const [, index] of translated.matchAll(/\{(\d+):(?:s|es)\}/g)) {
        expect(slots(source)).toContain(`{${index}}`);
      }
    }
  });

  it('keeps user text verbatim, selects Chinese by locale and falls back to English', () => {
    const value = '修复 #31 · {0} $&';
    setLanguage('zh-TW');
    expect(tr('已复制提交号 {0}', value)).toBe('已复制提交号 ' + value);
    setLanguage('fr');
    expect(tr('已复制提交号 {0}', value)).toBe('Copied commit hash ' + value);
    expect(tr('已排除 {0} 个分支 ×', 1)).toBe('Excluded 1 branch ×');
    expect(tr('已排除 {0} 个分支 ×', 3)).toBe('Excluded 3 branches ×');
    expect(formatDetailRelativeTime(3600, new Date(7200000))).toBe('1 hr ago');
  });
});
