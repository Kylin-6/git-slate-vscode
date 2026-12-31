import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { commands, env, Uri, window } from 'vscode';
import { openGuide } from '../../src/features/guide.js';
import { parseSettingsFile } from '../../src/shared/settingsFile.js';

vi.mock('vscode', () => ({
  env: { language: 'en' },
  Uri: { joinPath: (_: unknown, ...parts: string[]) => join(...parts) },
  window: { showQuickPick: vi.fn(), showTextDocument: vi.fn() },
  commands: { executeCommand: vi.fn() },
}));

const read = (file: string) => readFileSync(file, 'utf8');
const manifest = JSON.parse(read('package.json'));
const commandsInManifest = manifest.contributes.commands.map((c: { command: string }) => c.command).sort();

describe('bundled user guide', () => {
  it('opens only known chapters, including a fallback without Markdown preview', async () => {
    const root = {} as Uri;
    await openGuide(root, '../README');
    expect(commands.executeCommand).not.toHaveBeenCalled();
    await openGuide(root, 'settings');
    expect(commands.executeCommand).toHaveBeenCalledWith('markdown.showPreview', join('docs', 'en', 'settings.md'));
    Object.assign(env, { language: 'zh-cn' });
    vi.mocked(commands.executeCommand).mockRejectedValueOnce(new Error('preview disabled'));
    await openGuide(root, 'getting-started');
    expect(window.showTextDocument).toHaveBeenCalledWith(join('docs', 'getting-started.md'), { preview: true });
    await openGuide(root);
    const chapters = vi.mocked(window.showQuickPick).mock.calls[0][0] as unknown as { id: string }[];
    for (const folder of ['docs', 'docs/en']) {
      expect(readdirSync(folder).filter(f => f.endsWith('.md')).sort()).toEqual(chapters.map(c => c.id + '.md').sort());
    }
  });

  for (const [folder, readme] of [['docs', 'README.md'], ['docs/en', 'README.en.md']]) {
    it(`checks links, settings, commands and examples in ${folder}`, () => {
      const settings = read(join(folder, 'settings.md'));
      const rows = [...settings.matchAll(/^\| `(gitslate\.[\w.]+)` \| `([^`]+)` \|/gm)];
      const props = manifest.contributes.configuration.properties;
      expect(rows.map(row => row[1]).sort()).toEqual(Object.keys(props).sort());
      for (const [, key, value] of rows) expect(JSON.parse(value), key).toEqual(props[key].default);
      const shortcuts = read(join(folder, 'shortcuts.md'));
      for (const id of commandsInManifest) expect(shortcuts).toContain(`\`${id}\``);

      const files = [readme, ...readdirSync(folder).filter(f => f.endsWith('.md')).map(f => join(folder, f))];
      for (const file of files) {
        const body = read(file);
        for (const [, url] of body.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
          if (/^https?:/.test(url)) continue;
          const path = join(dirname(file), url);
          // VSCE renames README, CHANGELOG and LICENSE. Offline chapters must be self-contained.
          if (file !== readme) expect(path.split(/[\\/]/)[0], file + ' → ' + url).toBe('docs');
          expect(existsSync(path), file + ' → ' + url).toBe(true);
        }
        for (const [, json] of body.matchAll(/```json\n([\s\S]+?)\n```/g)) {
          expect(() => parseSettingsFile(json), file).not.toThrow();
        }
      }
    });
  }

  it('ships both translations and the getting started illustrations', () => {
    for (const file of ['package.nls.json', 'package.nls.zh-cn.json']) {
      const translations = JSON.parse(read(file));
      for (const [, id] of read('package.json').matchAll(/"%([\w.-]+)%"/g)) expect(translations[id], id).toBeTruthy();
      for (const step of manifest.contributes.walkthroughs[0].steps) {
        const path = step.media.image;
        expect(existsSync(path.startsWith('%') ? translations[path.slice(1, -1)] : path)).toBe(true);
      }
    }
  });
});
