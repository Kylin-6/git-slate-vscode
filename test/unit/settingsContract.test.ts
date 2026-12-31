import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_SETTING_KEYS, DEFAULT_SETTINGS, sanitizeSettingValue } from '../../src/shared/settings.js';
import { exportSettings, parseSettingsFile } from '../../src/shared/settingsFile.js';

const read = (file: string) => readFileSync(file, 'utf8');
const props = JSON.parse(read('package.json')).contributes.configuration.properties;

describe('settings contract', () => {
  it('keeps defaults, settings panel and localized configuration in sync', () => {
    const panel = read('webview-ui/src/settings/SettingsApp.tsx');
    const controls = [...panel.matchAll(/^\s+key: '([^']+)',/gm)].map((m) => m[1]);
    const languages = ['package.nls.json', 'package.nls.zh-cn.json'].map((file) => JSON.parse(read(file)));
    expect(controls.sort()).toEqual([...ALL_SETTING_KEYS].sort());
    expect(Object.keys(props).sort()).toEqual(ALL_SETTING_KEYS.map(k => 'gitslate.' + k).sort());
    for (const key of ALL_SETTING_KEYS) {
      const item = props['gitslate.' + key];
      expect(item.default, key).toEqual(DEFAULT_SETTINGS[key]);
      expect(sanitizeSettingValue(key, undefined), key).toEqual(item.default);
      expect(sanitizeSettingValue(key, item.default), key).toEqual(item.default);
      for (const lang of languages) expect(lang[item.description.slice(1, -1)], key).toBeTruthy();
    }
  });

  it('sanitizes partial section orders and graph preferences', () => {
    expect(sanitizeSettingValue('sidebar.sectionOrder', ['branches', 'bad', 'branches', 'shelves']))
      .toEqual(['branches', 'shelves', 'worktrees', 'submodules', 'stashes']);
    expect(sanitizeSettingValue('log.columns', ['date', 'bad', 'hash', 'date'])).toEqual(['date', 'hash']);
    expect(sanitizeSettingValue('log.columns', [])).toEqual([]);
    expect(sanitizeSettingValue('graph.pinnedBranches', [' a ', 'a', 'b', 'c', 'd', 'e', 'f', 'g']))
      .toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(sanitizeSettingValue('commit.template', 'fix: \n\n')).toBe('fix: \n\n');
    expect(sanitizeSettingValue('log.rowHeight', 4)).toBe(20);
    expect(sanitizeSettingValue('diff.contextLines', 0)).toBe(1);
    expect(sanitizeSettingValue('commit.wrapColumn', 6)).toBe(20);
  });

  it('round-trips scoped overrides without copying machine-specific executable paths', () => {
    const json = exportSettings({ 'log.columns': [], 'git.path': '/opt/git', 'sidebar.showShelves': false });
    expect(JSON.parse(json)).toEqual({ 'gitslate.log.columns': [], 'gitslate.sidebar.showShelves': false });
    const custom = {
      'branches.protectedPatterns': ['qa/*', 'demo/topic'],
      'log.excludedBranches': ['topic', 'refs/heads/new', 'refs/remotes/origin/dev'],
      'worktree.copyIgnoredFiles': ['.env', 'project/config.json'],
    };
    expect(parseSettingsFile(exportSettings(custom))).toEqual(custom);
    expect(parseSettingsFile(json)).toEqual({ 'log.columns': [], 'sidebar.showShelves': false });
    expect(parseSettingsFile(exportSettings(DEFAULT_SETTINGS))).toMatchObject({
      'commit.wrapColumn': 0, 'graph.pinnedBranches': ['main', 'master', 'develop'],
    });
  });

  it('rejects a whole import before writing unsupported or invalid values', () => {
    for (const invalid of [
      'bad', '[]', '{}', '{"editor.fontSize":12}', '{"gitslate.git.path":"example"}',
      '{"gitslate.log.columns":["foo"]}', '{"gitslate.log.rowHeight":"24"}',
      '{"gitslate.autolinks":["TASK => file:///path"]}', '{"gitslate.commit.wrapColumn":1}',
      '{"gitslate.appearance.compact":true,"gitslate.sidebar.showStashes":42}',
      '{"gitslate.graph.pinnedBranches":["refs/heads/fix"]}',
      '{"gitslate.log.excludedBranches":["refs/tags/v1"]}',
      '{"gitslate.branches.protectedPatterns":["review*"]}',
      '{"gitslate.worktree.copyIgnoredFiles":["../.env"]}',
      '{"gitslate.worktree.copyIgnoredFiles":["src/.git/config"]}',
    ]) expect(() => parseSettingsFile(invalid)).toThrow();
  });
});
