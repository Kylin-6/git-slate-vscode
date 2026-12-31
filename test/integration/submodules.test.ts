import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { runGit } from '../../src/git/runner.js';
import { shelvePaths, listShelves } from '../../src/git/shelf.js';
import { addSubmodule, checkModulePath, listSubmodules, updateSubmodule } from '../../src/git/submodules.js';

describe('local submodule management', () => {
  let tmp: string;
  let root: string;
  const sub = 'lib/flight code';
  const git = async (cwd: string, ...args: string[]) => (await runGit(args, { cwd })).stdout.trim();
  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gitslate-sub-'));
    root = path.join(tmp, 'parent');
    const source = path.join(tmp, 'source');
    for (const cwd of [root, source]) {
      await fs.mkdir(cwd);
      await git(cwd, 'init', '-b', 'main');
      await git(cwd, 'config', 'user.email', 'test@example.com');
      await git(cwd, 'config', 'user.name', 'Test');
      await git(cwd, 'commit', '--allow-empty', '-m', 'initial');
    }
    expect(await listSubmodules(root)).toEqual([]);
    await git(source, 'commit', '--allow-empty', '-m', 'second');
    await git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '--', source, sub);
    await git(root, 'commit', '-m', 'add module');
  });
  afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

  it('inspects the gitlink, blocks dirty updates and checks out only the recorded revision', async () => {
    const target = path.join(root, sub);
    const [initial] = await listSubmodules(root);
    expect(initial.current).toBe(await git(target, 'rev-parse', 'HEAD'));
    expect(initial.current).toBe(initial.expected);
    await git(target, 'checkout', 'HEAD~1');
    const [behind] = await listSubmodules(root);
    expect(behind.current).not.toBe(behind.expected);
    await expect(updateSubmodule(root, initial, 'update')).rejects.toThrow('变化');
    await fs.writeFile(path.join(target, 'user.c'), 'not committed');
    expect((await listSubmodules(root))[0].dirty).toBe(true);
    await expect(updateSubmodule(root, behind, 'update')).rejects.toThrow('未提交');
    expect(await fs.readFile(path.join(target, 'user.c'), 'utf8')).toBe('not committed');
    await fs.unlink(path.join(target, 'user.c'));
    await updateSubmodule(root, behind, 'update');
    expect((await listSubmodules(root))[0]).toEqual(initial);
    await updateSubmodule(root, initial, 'sync');
    await git(root, 'submodule', 'deinit', '--', sub);
    const [empty] = await listSubmodules(root);
    expect(empty.current).toBeUndefined();
    await updateSubmodule(root, empty, 'update');
    expect((await listSubmodules(root))[0]).toEqual(initial);
  });

  it('never removes a changed gitlink or the checked-out module when shelving', async () => {
    const target = path.join(root, sub);
    await git(target, 'checkout', 'HEAD~1');
    const expected = await git(target, 'rev-parse', 'HEAD');
    await expect(shelvePaths(root, 'module', [sub])).rejects.toThrow('子模块');
    expect(await git(target, 'rev-parse', 'HEAD')).toBe(expected);
    expect(await listShelves(root)).toEqual([]);
  });

  it('rejects bad paths and command transport addresses before invoking Git', async () => {
    await fs.symlink(tmp, path.join(root, 'outside'), 'dir');
    for (const relative of ['../source', '.git/module', 'outside/path', '/tmp', 'D:/other', '--force']) {
      await expect(checkModulePath(root, relative)).rejects.toThrow();
    }
    await expect(addSubmodule(root, 'ext::invalid', 'new')).rejects.toThrow('HTTPS');
    await expect(addSubmodule(root, 'https://example.invalid/r.git', sub)).rejects.toThrow('已存在');
  });
});
