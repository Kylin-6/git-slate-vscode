import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { ChangelistStateManager } from '../../src/state/changelist.js';
import { commitSelectedPaths, stashPush } from '../../src/git/operations.js';
import { getRangeCombinedDiff } from '../../src/git/diff.js';
import { runGit } from '../../src/git/runner.js';
import { applyPatch, fileCommitPatch, previewPatch, treePatch, workingRange } from '../../src/git/patch.js';
import { listShelves, restoreShelf, shelveHunk, shelvePaths, shelfFiles } from '../../src/git/shelf.js';
import { listPatch, modifyHunk, readHunks, resolveHunk } from '../../src/git/sidebarHunks.js';

describe('patches, hunks and shelves', () => {
  let root: string;
  const git = async (...args: string[]) => (await runGit(args, { cwd: root })).stdout.trim();
  const write = (p: string, data: string | Buffer) => fs.writeFile(path.join(root, p), data);
  const read = (p: string) => fs.readFile(path.join(root, p), 'utf8');
  const base = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n') + '\n';
  const edited = base.replace('line 0', 'first').replace('line 29', 'last');
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'git slate-patch-'));
    await git('init', '-b', 'main');
    await git('config', 'user.name', 'Test');
    await git('config', 'user.email', 'test@example.com');
    await git('config', 'core.autocrlf', 'false');
    await write('a b.txt', base);
    await write('other', 'other');
    await git('add', '-A');
    await git('commit', '-m', 'base');
  });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  it('does not select child files when a stale path has become a directory', async () => {
    const dir = path.join(root, 'other');
    await fs.unlink(dir);
    await fs.mkdir(dir);
    await write('other/unrelated', 'another task');
    await expect(workingRange(root, ['other'])).rejects.toThrow('路径');
    await expect(commitSelectedPaths(root, { paths: ['other'], message: 'stale' })).rejects.toThrow('路径');
    await expect(stashPush(root, { paths: ['other'], includeUntracked: true })).rejects.toThrow('路径');
    expect(await read('other/unrelated')).toBe('another task');
    expect(await git('log', '-1', '--format=%s')).toBe('base');
    expect(await git('diff', '--cached', '--name-only')).toBe('');
  });

  it('refuses a patch with paths outside the repository before writing any files', async () => {
    const patch = Buffer.from([
      'diff --git a/../outside b/../outside', 'new file mode 100644', '--- /dev/null',
      '+++ b/../outside', '@@ -0,0 +1 @@', '+test', '',
    ].join('\n'));
    await expect(previewPatch(root, patch)).rejects.toThrow();
    expect(await git('status', '--porcelain')).toBe('');
  });

  it('exports selected binary and non-UTF8 files byte for byte and rejects conflicts', async () => {
    const data = Buffer.from([0, 0, 222, 255, 2]);
    const legacy = Buffer.from([97, 255, 98, 10]);
    await write('b.bin', data);
    await write('file[1]', legacy);
    await write('other', 'staged');
    await git('add', 'other');
    const range = await workingRange(root, ['b.bin', 'file[1]']);
    const patch = await treePatch(root, range);
    expect(patch.includes('GIT binary patch')).toBe(true);
    expect(patch.includes(legacy)).toBe(true);
    expect(patch.includes('staged')).toBe(false);
    await expect(previewPatch(root, patch)).rejects.toThrow();
    await fs.unlink(path.join(root, 'b.bin'));
    await fs.unlink(path.join(root, 'file[1]'));
    expect(await previewPatch(root, patch)).toContain('b.bin');
    await applyPatch(root, patch);
    expect(await fs.readFile(path.join(root, 'b.bin'))).toEqual(data);
    expect(await fs.readFile(path.join(root, 'file[1]'))).toEqual(legacy);
    expect(await git('diff', '--cached', '--name-only')).toBe('other');
  });

  it('applies only a renamed file from a commit and preserves other staged edits', async () => {
    await git('switch', '-c', 'feature');
    await git('mv', 'a b.txt', 'renamed');
    await write('other', 'not selected');
    await git('commit', '-am', 'rename plus edit');
    const hash = await git('rev-parse', 'HEAD');
    await git('switch', 'main');
    await write('other', 'staged');
    await git('add', 'other');
    const patch = await fileCommitPatch(root, hash, 'renamed');
    await previewPatch(root, patch, true);
    await applyPatch(root, patch, true);
    expect(await read('renamed')).toBe(base);
    expect(await git('show', ':other')).toBe('staged');
    expect(await git('diff', '--name-only')).toBe('');
    await expect(fileCommitPatch(root, hash, 'unrelated')).rejects.toThrow();
  });

  it('shelves staged, unstaged and binary changes, restores one file across branches and keeps the copy', async () => {
    await write('a b.txt', edited);
    await write('binary', Buffer.from([0, 52]));
    await write('new', 'staged');
    await git('add', 'new');
    await write('other', 'untouched');
    await git('add', 'other');
    const item = await shelvePaths(root, '功能 A', ['a b.txt', 'binary', 'new']);
    expect(await read('a b.txt')).toBe(base);
    expect(await git('status', '--porcelain')).toBe('M  other');
    expect(await listShelves(root)).toEqual([item]);
    expect(await shelfFiles(root, item)).toEqual(['a b.txt', 'binary', 'new']);
    await git('switch', '-c', 'elsewhere');
    await restoreShelf(root, item, ['binary'], false);
    expect(await fs.readFile(path.join(root, 'binary'))).toEqual(Buffer.from([0, 52]));
    expect(await read('a b.txt')).toBe(base);
    expect(await listShelves(root)).toEqual([item]);
    await expect(restoreShelf(root, item, ['binary'], false)).rejects.toThrow();
    expect(await listShelves(root)).toEqual([item]);
    await fs.unlink(path.join(root, 'binary'));
    await restoreShelf(root, item, await shelfFiles(root, item), false);
    expect(await listShelves(root)).toEqual([]);
    expect(await read('a b.txt')).toBe(edited);
    expect(await read('new')).toBe('staged');
    expect(await git('show', ':other')).toBe('untouched');
  });

  it('compares only shelf files across branches, including untracked additions and deletions', async () => {
    await write('new[1]', 'new file\n');
    await fs.unlink(path.join(root, 'a b.txt'));
    const shelf = await shelvePaths(root, 'snapshot', ['new[1]', 'a b.txt']);
    const workingPaths = await shelfFiles(root, shelf);
    const compare = async () => (await getRangeCombinedDiff(root, shelf.to, undefined, { workingPaths }))
      .files.map((f) => f.path).sort();
    await git('switch', '-c', 'different');
    await write('other', 'outside the shelf');
    await git('commit', '-am', 'unrelated');
    await write('new1', 'another file');
    expect(await compare()).toEqual(['a b.txt', 'new[1]']);
    await restoreShelf(root, shelf, workingPaths, true);
    expect(await compare()).toEqual([]);
    await write('new[1]', 'edited again\n');
    expect(await compare()).toEqual(['new[1]']);
    expect(await git('diff', '--cached', '--name-only')).toBe('');
  });

  it('shelves text containing submodule mode strings without treating it as a gitlink', async () => {
    const value = 'file mode 160000\nsome other text 160000\n';
    await write('other', value);
    const shelf = await shelvePaths(root, 'documentation', ['other']);
    expect(await read('other')).toBe('other');
    await restoreShelf(root, shelf, ['other'], false);
    expect(await read('other')).toBe(value);
  });

  it('keeps independent hunks in the same file across lists while line numbers shift', async () => {
    const p = 'a b.txt';
    const state = new ChangelistStateManager({ get() {}, update() {} } as never);
    state.reconcileSelection('r', [p], [p]);
    const task = state.saveList('r', 'task');
    const second = state.saveList('r', 'second');
    await write(p, edited.replace('first', 'first\ninserted').replace('line 15', 'middle'));
    await write('other', 'unrelated');
    await git('add', 'other');
    const keys = (await readHunks(root, p, false)).map((h) => h.preview.key);
    expect(keys).toHaveLength(3);
    state.moveHunk('r', p, keys, keys[0], 'default', task);
    state.moveHunk('r', p, keys, keys[1], 'default', second);
    const selection = async (id: string) => ({
      path: p, patch: await listPatch(root, p, state.getSplitFiles('r')[0].hunks, id),
    });
    const first = await selection(task);
    const range = await workingRange(root, [], [first]);
    expect(await git('show', range.to + ':' + p)).toBe(base.replace('line 0', 'first\ninserted').trim());
    await commitSelectedPaths(root, { message: 'first', paths: [], partial: [first] });
    state.consumeHunks('r', [p], task);
    expect(await git('show', 'HEAD:' + p)).toBe(base.replace('line 0', 'first\ninserted').trim());
    const middle = await selection(second);
    const shelf = await shelvePaths(root, 'second', [], [middle]);
    state.consumeHunks('r', [p], second);
    expect(state.getSplitFiles('r')).toHaveLength(0);
    expect(state.pathsInList('r', [p], 'default')).toEqual([p]);
    expect(await read(p)).toBe(edited.replace('first', 'first\ninserted'));
    expect(await git('show', ':other')).toBe('unrelated');
    await restoreShelf(root, shelf, [p], false);
    expect(await read(p)).toContain('middle');
  });

  it('stashes a split selection with a new file but excludes other hunks and staged files', async () => {
    const p = 'a b.txt';
    await write(p, edited);
    await write('extra', 'untracked');
    await write('other', 'already staged');
    await git('add', 'other');
    const assigned = (await readHunks(root, p, false)).map((h, i) => ({ key: h.preview.key, listId: i ? 'b' : 'a' }));
    const patch = await listPatch(root, p, assigned, 'a');
    await stashPush(root, { paths: ['extra'], partial: [{ path: p, patch }], includeUntracked: true });
    expect(await git('stash', 'show', '--name-only')).toBe('a b.txt\nextra');
    expect(await git('show', 'stash:a b.txt')).toBe(base.replace('line 0', 'first').trim());
    expect(await read(p)).toBe(base.replace('line 29', 'last'));
    expect(await git('show', ':other')).toBe('already staged');
  });

  it('combines disjoint hunks and refuses stale or partially staged split files', async () => {
    const p = 'a b.txt';
    await write(p, edited.replace('line 15', 'middle'));
    const assigned = (await readHunks(root, p, false)).map((h, i) => ({ key: h.preview.key, listId: i === 1 ? 'b' : 'a' }));
    const patch = await listPatch(root, p, assigned, 'a');
    const partial = [{ path: p, patch }];
    const range = await workingRange(root, [], partial);
    expect(await git('show', range.to + ':' + p)).toBe(edited.trim());
    await write(p, edited);
    await expect(listPatch(root, p, assigned, 'b')).rejects.toThrow('已改变');
    await git('add', p);
    await expect(commitSelectedPaths(root, { paths: [], partial, message: 'invalid' })).rejects.toThrow('暂存');
    expect(await git('log', '-1', '--format=%s')).toBe('base');
  });

  it('previews and stages one hunk, rejects stale ids and shelves only the remaining hunk', async () => {
    const file = 'a b.txt';
    await write(file, edited);
    const hunks = await readHunks(root, file, false);
    const [short] = await readHunks(root, file, false, 1);
    expect(short.preview.lines).toHaveLength(1);
    expect(short.preview.truncated).toBe(true);
    expect(short.preview.id).toBe(hunks[0].preview.id);
    expect(short.patch.equals(hunks[0].patch)).toBe(true);
    expect(hunks).toHaveLength(2);
    expect(hunks[0].preview.lines).toEqual(['-line 0', '+first']);
    await modifyHunk(root, hunks[0].patch, 'stage');
    await expect(resolveHunk(root, file, false, hunks[0].preview.id)).rejects.toThrow('变化');
    expect(await git('show', ':a b.txt')).toBe(base.replace('line 0', 'first').trim());
    await expect(shelvePaths(root, 'mixed', [file])).rejects.toThrow('部分暂存');
    const last = (await readHunks(root, file, false))[0];
    const item = await shelveHunk(root, 'last', last.patch);
    expect(await read(file)).toBe(base.replace('line 0', 'first'));
    expect(await git('diff', '--name-only')).toBe('');
    await restoreShelf(root, item, [file], true);
    expect(await read(file)).toBe(edited);
    const [first] = await readHunks(root, file, true);
    await modifyHunk(root, first.patch, 'unstage');
    expect(await git('diff', '--cached', '--name-only')).toBe('');
    await modifyHunk(root, (await readHunks(root, file, false))[1].patch, 'discard');
    expect(await read(file)).toBe(base.replace('line 0', 'first'));
  });
});
