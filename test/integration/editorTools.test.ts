import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { showBackups } from '../../src/features/recovery.js';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { runBatch, selectCommits, selectedRange, squashSelection } from '../../src/git/batch.js';
import { currentBranchState } from '../../src/git/rebase.js';
import { runConflictOperation } from '../../src/git/conflict.js';
import { rebaseOntoBranch } from '../../src/git/operations.js';
import { treePatch } from '../../src/git/patch.js';
import { runGit } from '../../src/git/runner.js';
import { getFileHistoryPage } from '../../src/git/inspect.js';
import { readLineDiff } from '../../src/git/lineDiff.js';
import { applyRebase, backupHead, prepareRebase, prepareFixup, commitFixup } from '../../src/git/rebase.js';
import { foldFixups } from '../../src/shared/rebase.js';

vi.mock('vscode', () => ({
  window: {
    showQuickPick: async (items: unknown[]) => items[0],
    showInputBox: async () => 'restored',
    showInformationMessage: vi.fn(),
  },
}));

describe('Git editor tools', () => {
  let root: string;
  let file: string;
  const git = async (...args: string[]) => (await runGit(args, { cwd: root })).stdout.trim();
  async function commit(name: string, content: string, subject = name) {
    await fs.writeFile(path.join(root, name), content);
    await git('add', '-A');
    await git('commit', '-m', subject);
    return git('rev-parse', 'HEAD');
  }
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'git slate-'));
    await git('init', '-b', 'main');
    await git('config', 'user.name', 'Test');
    await git('config', 'user.email', 'test@example.com');
    file = path.join(root, 'main.c');
    await commit('main.c', 'int a;\nint b = 3;\nint c;\n', 'initial');
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('creates a recovery branch without moving HEAD or disturbing staged and unstaged edits', async () => {
    const original = await git('rev-parse', 'HEAD');
    await backupHead(root, original);
    const head = await commit('another', 'after');
    await fs.writeFile(file, 'staged');
    await git('add', 'main.c');
    await fs.writeFile(file, 'unstaged');
    await showBackups(root);
    expect(await git('rev-parse', 'restored')).toBe(original);
    expect(await git('rev-parse', 'HEAD')).toBe(head);
    expect(await git('branch', '--show-current')).toBe('main');
    expect(await git('show', ':main.c')).toBe('staged');
    expect(await fs.readFile(file, 'utf8')).toBe('unstaged');
    await expect(showBackups(root)).rejects.toThrow();
    expect(await git('rev-parse', 'restored')).toBe(original);
  });

  it('builds a sparse patch without intervening commits or real index changes', async () => {
    const base = await git('rev-parse', 'HEAD');
    const a = await commit('a', 'one');
    const skipped = await commit('other', 'omitted');
    const b = await commit('b', 'two');
    await fs.writeFile(file, 'unrelated');
    await git('add', 'main.c');
    const rows = [
      { hash: b, parents: [skipped], subject: 'b' },
      { hash: skipped, parents: [a], subject: 'other' },
      { hash: a, parents: [base], subject: 'a' },
    ];
    const selected = selectCommits(rows, [a, b]);
    expect(selected.map((r) => r.hash)).toEqual([b, a]);
    const range = await selectedRange(root, selected);
    const patch = (await treePatch(root, range)).toString();
    expect(patch).toContain('+one');
    expect(patch).toContain('+two');
    expect(patch).not.toContain('omitted');
    expect(await git('diff', '--cached', '--name-only')).toBe('main.c');
    const plan = await prepareRebase(root, a);
    expect(() => squashSelection(plan, selected)).toThrow('连续');
    expect(squashSelection(plan, rows).map((s) => s.action)).toEqual(['pick', 'squash', 'squash']);
    await expect(runBatch(root, rows, 'revert', await currentBranchState(root))).rejects.toThrow('工作区');
  });

  it('cherry-picks oldest first and reverts newest first, backing up each starting point', async () => {
    const base = await git('rev-parse', 'HEAD');
    await git('switch', '-c', 'feature');
    const a = await commit('a', 'one', 'create a');
    const b = await commit('a', 'two', 'edit a');
    const rows = [
      { hash: b, parents: [a], subject: 'edit a' },
      { hash: a, parents: [base], subject: 'create a' },
    ];
    await git('switch', 'main');
    const initial = await currentBranchState(root);
    const backup = await runBatch(root, rows, 'cherry-pick', initial);
    expect(await git('rev-parse', backup)).toBe(base);
    expect(await git('show', 'HEAD:a')).toBe('two');
    expect(await git('log', '-2', '--format=%s')).toBe('edit a\ncreate a');
    await expect(runBatch(root, rows, 'revert', initial)).rejects.toThrow('已改变');
    await runBatch(root, rows, 'revert', await currentBranchState(root));
    expect(await git('diff', '--name-status', base, 'HEAD')).toBe('');
  });

  it('aborts the entire sequence after a conflict in a later pick', async () => {
    const base = await git('rev-parse', 'HEAD');
    await git('switch', '-c', 'other');
    const a = await commit('a', 'new');
    const b = await commit('main.c', 'other version');
    await git('switch', 'main');
    const start = await commit('main.c', 'local version');
    const rows = [
      { hash: b, parents: [a], subject: 'conflict' },
      { hash: a, parents: [base], subject: 'new' },
    ];
    await expect(runBatch(root, rows, 'cherry-pick', await currentBranchState(root))).rejects.toThrow('恢复引用');
    await runConflictOperation(root, 'cherry-pick', 'abort');
    expect(await git('rev-parse', 'HEAD')).toBe(start);
    expect(await git('status', '--porcelain')).toBe('');
  });

  it('restores tracked edits after opt-in interactive and branch rebases', async () => {
    const first = await commit('a', 'unchanged');
    const plan = await prepareRebase(root, first);
    await fs.writeFile(file, 'local edit');
    await applyRebase(root, plan, [{ ...plan.steps[0], action: 'reword', message: 'new subject' }], true);
    expect(await fs.readFile(file, 'utf8')).toBe('local edit');
    expect(await git('log', '-1', '--format=%s')).toBe('new subject');
    await git('branch', 'upstream');
    await rebaseOntoBranch(root, 'upstream', true);
    expect(await fs.readFile(file, 'utf8')).toBe('local edit');
    expect(await git('stash', 'list')).toBe('');
  });

  it('reports a conflict while restoring an autostash even if Git finished the rebase', async () => {
    await git('switch', '-c', 'upstream');
    const target = await commit('main.c', 'changed upstream\n');
    await git('switch', 'main');
    await fs.writeFile(file, 'my local work\n');
    await expect(rebaseOntoBranch(root, 'upstream', true)).rejects.toThrow('恢复自动贮藏');
    expect(await git('rev-parse', 'HEAD')).toBe(target);
    expect(await git('diff', '--name-only', '--diff-filter=U')).toBe('main.c');
    expect(await git('show', 'stash:main.c')).toBe('my local work');
  });

  it('limits hover previews to the selected line and its previous value', async () => {
    const signal = new AbortController().signal;
    expect((await readLineDiff(root, 'main.c', 2, signal))?.snippet).toBe('+int b = 3;');
    await commit('main.c', 'int x;\nint b = 9;\nint y;\n', 'change all');
    expect((await readLineDiff(root, 'main.c', 2, signal))?.snippet).toBe('-int b = 3;\n+int b = 9;');
  });

  it('finds the original changed line after a rename and line shift', async () => {
    const hash = await commit('main.c', 'int a;\nint b = 8;\nint c;\n', 'change');
    await git('mv', 'main.c', 'new name.c');
    await commit('new name.c', 'hello\nint a;\nint b = 8;\nint c;\n', 'rename');
    const diff = await readLineDiff(root, 'new name.c', 3, new AbortController().signal);
    expect(diff?.hash).toBe(hash);
    const page = await getFileHistoryPage(root, diff!.file, { revision: diff!.hash });
    expect(page.items.map((item) => item.subject)).toEqual(['change', 'initial']);
    expect(diff?.snippet).toContain('-int b = 3;\n+int b = 8;');
    expect(diff?.words?.newSegments).toContainEqual({ changed: true, text: '8' });
  });

  it('previews a working change with and without saved contents', async () => {
    const signal = new AbortController().signal;
    await fs.writeFile(file, 'saved\nint b = 3;\nint c;\n');
    expect((await readLineDiff(root, 'main.c', 1, signal))?.snippet).toContain('+saved');
    expect((await readLineDiff(root, 'main.c', 1, signal, 'unsaved\nint b = 3;\nint c;\n'))?.snippet)
      .toContain('+unsaved');
  });

  it('reorders, drops, squashes and rewords while preserving a backup and literal messages', async () => {
    const start = await commit('a', 'a');
    await commit('b', 'b');
    await commit('c', 'c');
    await commit('d', 'd');
    const head = await git('rev-parse', 'HEAD');
    await git('update-ref', 'refs/remotes/origin/main', head);
    const plan = await prepareRebase(root, start);
    expect(plan.published).toBe(true);
    const [a, b, c, d] = plan.steps;
    const message = "new 'title' $(false)\n\nexec false";
    const backup = await applyRebase(root, plan, [
      { ...b, action: 'reword', message }, a, { ...c, action: 'squash' }, { ...d, action: 'drop' },
    ]);
    expect(await git('rev-parse', backup)).toBe(head);
    expect(await git('log', '-1', '--format=%B', 'HEAD~')).toBe(message);
    expect(await git('log', '-1', '--format=%B')).toContain('c');
    expect(await git('rev-list', '--count', 'HEAD')).toBe('3');
    expect(await git('ls-files')).toBe('a\nb\nc\nmain.c');
  });

  it('creates a staged fixup and folds it into the original commit', async () => {
    const target = await commit('a', 'value');
    await commit('b', 'other');
    await fs.writeFile(path.join(root, 'a'), 'corrected');
    await git('add', 'a');
    await fs.appendFile(file, 'local');
    const fixup = await prepareFixup(root, target);
    await commitFixup(root, fixup, 'fixup');
    expect(await git('log', '-1', '--format=%s')).toBe('fixup! a');
    expect(await git('diff', '--name-only')).toBe('main.c');
    await git('restore', 'main.c');
    const plan = await prepareRebase(root, target);
    await applyRebase(root, plan, foldFixups(plan.steps));
    expect(await git('log', '-2', '--format=%s')).toBe('b\na');
    expect(await git('show', 'HEAD~:a')).toBe('corrected');
  });

  it('can abort a conflicting reorder and recover the exact original head', async () => {
    const target = await commit('main.c', 'first change\n', 'first');
    const head = await commit('main.c', 'second change\n', 'second');
    const plan = await prepareRebase(root, target);
    await expect(applyRebase(root, plan, [...plan.steps].reverse())).rejects.toThrow('恢复引用');
    expect(await git('for-each-ref', '--format=%(objectname)', 'refs/gitslate/backup')).toBe(head);
    await git('rebase', '--abort');
    expect(await git('rev-parse', 'HEAD')).toBe(head);
    expect(await git('status', '--porcelain')).toBe('');
  });

  it('handles initial commit reword and staged squash, including a changed index', async () => {
    const head = await git('rev-parse', 'HEAD');
    const plan = await prepareRebase(root, head);
    await applyRebase(root, plan, [{ ...plan.steps[0], action: 'reword', message: 'updated root' }]);
    expect(await git('log', '-1', '--format=%s')).toBe('updated root');
    const target = await git('rev-parse', 'HEAD');
    await fs.appendFile(file, 'extra');
    await git('add', 'main.c');
    const old = await prepareFixup(root, target);
    await fs.appendFile(file, 'more');
    await git('add', 'main.c');
    await expect(commitFixup(root, old, 'fixup')).rejects.toThrow('暂存内容');
    await commitFixup(root, await prepareFixup(root, target), 'squash');
    expect(await git('log', '-1', '--format=%s')).toBe('squash! updated root');
  });

  it('rejects a stale plan, dirty worktree, duplicate hashes and injected actions', async () => {
    const target = await commit('a', 'value');
    const plan = await prepareRebase(root, target);
    const step = plan.steps[0];
    await expect(applyRebase(root, plan, [step, step])).rejects.toThrow();
    await expect(applyRebase(root, plan, [{ ...step, action: 'exec' as never }])).rejects.toThrow();
    await fs.appendFile(file, 'changed');
    await expect(applyRebase(root, plan, [step])).rejects.toThrow();
    const head = await commit('new', 'new');
    await expect(applyRebase(root, plan, [step])).rejects.toThrow();
    expect(await git('rev-parse', 'HEAD')).toBe(head);
  });
});
