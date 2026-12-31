import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as runner from '../../src/git/runner.js';
import { cleanBranches, previewCleanup } from '../../src/git/cleanup.js';
import { BlameCache } from '../../src/git/blame.js';
import { runGit } from '../../src/git/runner.js';
import { getRepoStatus } from '../../src/git/status.js';
import {
  checkoutBranch,
  checkoutRef,
  commitSelectedPaths,
  commitStaged,
  createBranchAt,
  createTagAt,
  deleteBranch,
  getLastCommit,
  listStashes,
  mergeBranch,
  renameBranch,
  resetToCommit,
  revertCommit,
  stagePaths,
  stashApply,
  stashDrop,
  stashPop,
  stashPush,
  undoLastCommit,
} from '../../src/git/operations.js';
import { addWorktree, listWorktrees, removeWorktree } from '../../src/git/worktree.js';
import {
  applyHunkAction,
  applyLineAction,
  getWorkingCombinedDiff,
  getRangeCombinedDiff,
  getCommitCombinedDiff,
} from '../../src/git/diff.js';
import { detectRepoOperation, runConflictOperation } from '../../src/git/conflict.js';
import { getGitRefsSummary, listBranches } from '../../src/git/branch.js';
import {
  getCommitDetail,
  getCommitLogPage,
  getRangeCompareDetail,
  getTimelineLogPage,
  resolveTimelineBaseCommit,
} from '../../src/git/log.js';
import {
  getFileContentAtCommit,
  getFileHistoryPage,
  getLineHistory,
  restoreFileToCommit,
} from '../../src/git/inspect.js';

describe('real git workflow integration', () => {
  let tmpBase: string;
  let repoRoot: string;

  beforeEach(async () => {
    tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'gitslate-test-'));
    repoRoot = path.join(tmpBase, 'repo');
    await fs.mkdir(repoRoot);
    await runGit(['init', '-b', 'main'], { cwd: repoRoot });
    await runGit(['config', 'user.name', 'Test User'], { cwd: repoRoot });
    await runGit(['config', 'user.email', 'test@example.com'], { cwd: repoRoot });

    await fs.writeFile(path.join(repoRoot, 'a.txt'), 'line1\nline2\nline3\n', 'utf8');
    await fs.writeFile(path.join(repoRoot, 'b.txt'), 'hello\nworld\n', 'utf8');
    await runGit(['add', '-A'], { cwd: repoRoot });
    await runGit(['commit', '-m', 'init: base files'], { cwd: repoRoot });
  });

  afterEach(async () => {
    await fs.rm(tmpBase, { recursive: true, force: true });
  });

  it('isolates a list stash from unrelated staged and untracked changes', async () => {
    const git = async (...args: string[]) => (await runGit(args, { cwd: repoRoot })).stdout;
    await fs.writeFile(path.join(repoRoot, 'a.txt'), 'staged\n');
    await fs.writeFile(path.join(repoRoot, 'b.txt'), 'other\n');
    await git('add', 'a.txt', 'b.txt');
    await fs.writeFile(path.join(repoRoot, 'a.txt'), 'worktree\n');
    await fs.writeFile(path.join(repoRoot, 'file[1]'), 'untracked\n');
    await fs.writeFile(path.join(repoRoot, 'file1'), 'other untracked\n');
    await stashPush(repoRoot, { paths: ['a.txt', 'file[1]'], includeUntracked: true, message: 'feature' });
    expect(await git('stash', 'show', '--include-untracked', '--name-only')).toBe('a.txt\nfile[1]\n');
    expect(await git('show', 'stash^2:a.txt')).toBe('staged\n');
    expect(await git('show', 'stash:a.txt')).toBe('worktree\n');
    expect(await git('show', 'stash^2:b.txt')).toBe('hello\nworld\n');
    expect(await git('diff', '--cached', '--name-only')).toBe('b.txt\n');
    expect(await git('show', ':b.txt')).toBe('other\n');
    expect(await fs.readFile(path.join(repoRoot, 'file1'), 'utf8')).toBe('other untracked\n');
    await expect(stashPush(repoRoot, { paths: [] })).rejects.toThrow('没有');
  });

  it('refuses a stale commit on a different branch even when both branches have the same tip', async () => {
    const git = async (...args: string[]) => (await runGit(args, { cwd: repoRoot })).stdout.trim();
    const expected = { headOid: await git('rev-parse', 'HEAD'), branch: 'main' };
    await git('switch', '-c', 'elsewhere');
    await fs.writeFile(path.join(repoRoot, 'a.txt'), 'pending\n');
    await git('add', 'a.txt');
    const options = { message: 'wrong branch', paths: ['a.txt'], expected };
    await expect(commitSelectedPaths(repoRoot, options)).rejects.toThrow('分支');
    await expect(commitStaged(repoRoot, options)).rejects.toThrow('分支');
    expect(await git('rev-parse', 'HEAD')).toBe(expected.headOid);
    expect(await git('diff', '--cached', '--name-only')).toBe('a.txt');
    await git('switch', 'main');
    await git('commit', '--allow-empty', '-m', 'external');
    await fs.writeFile(path.join(repoRoot, 'a.txt'), 'more\n');
    await expect(commitSelectedPaths(repoRoot, options)).rejects.toThrow('HEAD');
    expect(await git('log', '-1', '--format=%s')).toBe('external');
  });

  it('does not bypass a pending merge when committing a changelist', async () => {
    const git = async (...args: string[]) => (await runGit(args, { cwd: repoRoot })).stdout.trim();
    await git('switch', '-c', 'feature');
    await fs.writeFile(path.join(repoRoot, 'a.txt'), 'merged\n');
    await git('commit', '-am', 'feature');
    await git('switch', 'main');
    const original = await git('rev-parse', 'HEAD');
    await git('merge', '--no-ff', '--no-commit', 'feature');
    await expect(commitSelectedPaths(repoRoot, { paths: ['a.txt'], message: 'missing parent' }))
      .rejects.toThrow('合并');
    expect(await git('rev-parse', 'HEAD')).toBe(original);
    expect(await git('rev-parse', 'MERGE_HEAD')).toBe(await git('rev-parse', 'feature'));
    expect(await git('diff', '--cached', '--name-only')).toBe('a.txt');
  });

  it('commits literal file names without capturing matches in another list', async () => {
    await fs.writeFile(path.join(repoRoot, 'file[1]'), 'included');
    await fs.writeFile(path.join(repoRoot, 'file1'), 'other');
    await runGit(['add', 'file1'], { cwd: repoRoot });
    await commitSelectedPaths(repoRoot, { paths: ['file[1]'], message: 'one' });
    expect((await runGit(['diff', '--name-only', 'HEAD^', 'HEAD'], { cwd: repoRoot })).stdout).toBe('file[1]\n');
    expect((await runGit(['diff', '--cached', '--name-only'], { cwd: repoRoot })).stdout).toBe('file1\n');
  });

  it('maps blame ranges across committed, saved and unsaved changes', async () => {
    const cache = new BlameCache();
    const file = path.join(repoRoot, 'a.txt');
    await fs.writeFile(file, 'line1\nchanged\nline3\n');
    const saved = await cache.loadFile(repoRoot, file);
    expect(saved.size).toBe(3);
    expect(saved.get(1)).toMatchObject({ author: 'Test User', summary: 'init: base files' });
    expect(saved.get(2)?.isUncommitted).toBe(true);
    expect(saved.get(3)).toBe(saved.get(1));

    cache.invalidateFile(file);
    const dirty = await cache.loadFile(repoRoot, file, () => 'new\nline1\nline2\nline3\n');
    expect(dirty.size).toBe(4);
    expect(dirty.get(1)?.isUncommitted).toBe(true);
    expect(dirty.get(2)).toEqual(saved.get(1));
    expect(dirty.get(4)).toBe(dirty.get(2));
  });

  it('loads a commit subject and patch together and can defer log totals', async () => {
    const diff = await getCommitCombinedDiff(repoRoot, 'HEAD');
    expect(diff.subtitle).toBe('init: base files · Test User');
    expect(diff.files.map((file) => file.path)).toEqual(['a.txt', 'b.txt']);
    expect(diff.totalAdditions).toBe(5);
    await runGit(['commit', '--allow-empty', '-m', 'empty'], { cwd: repoRoot });
    expect((await getCommitCombinedDiff(repoRoot, 'HEAD')).files).toEqual([]);

    const filter = { search: '', branch: '', author: '', date: 'all' as const, path: '' };
    const page = await getCommitLogPage(repoRoot, filter, { limit: 1, includeTotalCount: 'defer' });
    expect(page.commits).toHaveLength(1);
    expect(page.totalCount).toBeNull();
    expect(await page.pendingCount).toBe(2);
    const all = await getCommitLogPage(repoRoot, filter, { includeTotalCount: 'defer' });
    expect(all.totalCount).toBe(2);
    expect(all.pendingCount).toBeUndefined();
  });

  it('reads only the next history page, keeps graph lanes continuous and retries if the boundary moved', async () => {
    const git = (...args: string[]) => runGit(args, { cwd: repoRoot });
    await git('switch', '-c', 'side');
    await git('commit', '--allow-empty', '-m', 'topic');
    await git('switch', 'main');
    await git('commit', '--allow-empty', '-m', 'work');
    await git('merge', '--no-ff', 'side', '-m', 'merge topic');
    await git('commit', '--allow-empty', '-m', 'last');
    const filter = { search: '', branch: '', author: '', date: 'all' as const, path: '' };
    const first = await getCommitLogPage(repoRoot, filter, { limit: 3 });
    const full = await getCommitLogPage(repoRoot, filter, { limit: 5 });
    const options = { limit: 5, previous: first.commits };
    const spy = vi.spyOn(runner, 'runGit');
    try {
      const next = await getCommitLogPage(repoRoot, filter, options);
      const timeline = await getTimelineLogPage(repoRoot, { scope: 'all', ...options });
      expect(next).toEqual(full);
      expect(timeline).toEqual({ commits: full.commits, hasMore: false });
      expect(spy).toHaveBeenCalledTimes(2);
      for (const [args] of spy.mock.calls) {
        expect(args).toEqual(expect.arrayContaining(['log', '--skip=2', '--max-count=4']));
      }
      await git('commit', '--allow-empty', '-m', 'new head');
      const moved = await getCommitLogPage(repoRoot, filter, options);
      expect(moved).toEqual(await getCommitLogPage(repoRoot, filter, { limit: 5 }));
      expect(moved.hasMore).toBe(true);
      expect(moved.commits[0].subject).toBe('new head');
    } finally {
      spy.mockRestore();
    }
  });

  it('protects defaults, unmerged work, remote defaults and other worktrees during branch cleanup', async () => {
    const git = async (...args: string[]) => (await runGit(args, { cwd: repoRoot })).stdout.trim();
    for (const name of ['done', 'develop', 'release/1', 'active', 'legacy', 'gone']) await git('branch', name);
    await git('remote', 'add', 'origin', repoRoot);
    await git('update-ref', 'refs/remotes/origin/legacy', 'HEAD');
    await git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/legacy');
    await git('config', 'branch.gone.remote', 'origin');
    await git('config', 'branch.gone.merge', 'refs/heads/gone');
    await git('worktree', 'add', path.join(tmpBase, 'active'), 'active');
    await git('switch', '-c', 'wip');
    await git('commit', '--allow-empty', '-m', 'not merged');
    await git('switch', 'main');
    const preview = await previewCleanup(repoRoot);
    expect(preview.branches.filter((b) => !b.blocked).map((b) => b.name)).toEqual(['done', 'gone']);
    expect(preview.branches.find((b) => b.name === 'gone')?.upstreamGone).toBe(true);
    expect(preview.branches.find((b) => b.name === 'active')?.blocked).toContain('工作树');
    await expect(cleanBranches(repoRoot, preview, ['done'], ['done'])).rejects.toThrow('已取消');
    await git('branch', 'review/keep');
    await git('branch', 'reviewed');
    const protectedPreview = await previewCleanup(repoRoot, ['review/*', 'done']);
    expect(protectedPreview.branches.filter((b) => !b.blocked).map((b) => b.name)).toEqual(['gone', 'reviewed']);
    await expect(cleanBranches(repoRoot, protectedPreview, ['review/keep'])).rejects.toThrow('已取消');
    await expect(cleanBranches(repoRoot, preview, ['done', 'wip'])).rejects.toThrow('已取消');
    expect(await git('branch', '--list', 'done')).toBe('done');
    await cleanBranches(repoRoot, preview, ['done', 'gone']);
    expect(await git('branch', '--list', 'done', 'gone')).toBe('');
    await git('branch', 'fresh');
    const stale = await previewCleanup(repoRoot);
    await git('branch', '-f', 'fresh', 'wip');
    await expect(cleanBranches(repoRoot, stale, ['fresh'])).rejects.toThrow('已取消');
    expect(await git('rev-parse', 'fresh')).toBe(await git('rev-parse', 'wip'));
  });

  it('excludes branch-only history while retaining shared commits and matching totals', async () => {
    await runGit(['switch', '-c', 'feature'], { cwd: repoRoot });
    await runGit(['commit', '--allow-empty', '-m', 'exclusive'], { cwd: repoRoot });
    await runGit(['switch', 'main'], { cwd: repoRoot });
    await runGit(['commit', '--allow-empty', '-m', 'main work'], { cwd: repoRoot });
    const filter = { search: '', branch: '', author: '', date: 'all' as const, path: '', excludedRefs: ['refs/heads/feature'] };
    const page = await getCommitLogPage(repoRoot, filter, { limit: 1, includeTotalCount: true });
    expect(page.totalCount).toBe(2);
    const all = await getCommitLogPage(repoRoot, filter);
    expect(all.commits.map((c) => c.subject)).toEqual(['main work', 'init: base files']);
  });

  it('commits only selected paths without polluting existing staged index, and supports soft undo', async () => {
    // User stages b.txt in their real index
    await fs.writeFile(path.join(repoRoot, 'b.txt'), 'hello\nworld\nstaged-line\n', 'utf8');
    await stagePaths(repoRoot, ['b.txt']);

    // User also modifies a.txt and creates a Chinese untracked file
    await fs.writeFile(path.join(repoRoot, 'a.txt'), 'line1\nline2-edited\nline3\nline4\n', 'utf8');
    await fs.writeFile(path.join(repoRoot, '中文说明.md'), '# 标题\n内容\n', 'utf8');

    const beforeStatus = await getRepoStatus(repoRoot);
    expect(beforeStatus.changes.find((c) => c.path === 'a.txt')).toMatchObject({
      additions: 2,
      deletions: 1,
    });
    expect(beforeStatus.untracked.find((u) => u.path === '中文说明.md')).toMatchObject({
      additions: 2,
      deletions: 0,
    });

    // Partial commit ONLY a.txt and 中文说明.md (leaving staged b.txt untouched!)
    await commitSelectedPaths(repoRoot, {
      message: 'feat: partial commit',
      paths: ['a.txt', '中文说明.md'],
    });

    const last = await getLastCommit(repoRoot);
    expect(last?.subject).toBe('feat: partial commit');

    // Verify b.txt is STILL staged in the real index and was NOT committed
    const afterStatus = await getRepoStatus(repoRoot);
    expect(afterStatus.changes).toHaveLength(1);
    expect(afterStatus.changes[0]).toMatchObject({
      path: 'b.txt',
      staged: true,
      unstaged: false,
    });
    expect(afterStatus.untracked).toHaveLength(0);

    // Undo last commit (git reset --soft HEAD~1)
    await undoLastCommit(repoRoot);
    const afterUndoLast = await getLastCommit(repoRoot);
    expect(afterUndoLast?.subject).toBe('init: base files');
    const afterUndoStatus = await getRepoStatus(repoRoot);
    expect(afterUndoStatus.changes.some((c) => c.path === 'a.txt')).toBe(true);
    expect(afterUndoStatus.changes.some((c) => c.path === '中文说明.md')).toBe(true);
  });

  it('lists worktrees with merged status and supports add/remove', async () => {
    const wtPath = path.join(tmpBase, 'wt-feat');
    await addWorktree(repoRoot, wtPath, 'feat/demo', true);

    const wts = await listWorktrees(repoRoot);
    expect(wts).toHaveLength(2);
    expect(wts[0]).toMatchObject({ isMain: true, isCurrent: true });
    // feat/demo points to same commit as main -> already merged
    expect(wts[1]).toMatchObject({
      branch: 'feat/demo',
      isMain: false,
      isCurrent: false,
      isMerged: true,
    });

    await removeWorktree(repoRoot, wtPath);
    const afterRemove = await listWorktrees(repoRoot);
    expect(afterRemove).toHaveLength(1);
  });

  it('uses the chosen context for working, staged, commit and range diffs without changing file contents', async () => {
    const filename = path.join(repoRoot, 'context.txt');
    const before = Array.from({ length: 30 }, (_, i) => `line ${i}\n`).join('');
    await fs.writeFile(filename, before);
    await runGit(['add', 'context.txt'], { cwd: repoRoot });
    await runGit(['commit', '-m', 'base'], { cwd: repoRoot });
    const after = before.replace('line 14', 'replaced');
    await fs.writeFile(filename, after);
    const working = await getWorkingCombinedDiff(repoRoot, { contextLines: 1 });
    expect(working.files[0].hunks[0].lines).toHaveLength(4);
    await applyHunkAction(repoRoot, working.files[0], working.files[0].hunks[0], 'stage');
    const staged = await getWorkingCombinedDiff(repoRoot, { contextLines: 6, stagedOnly: true });
    expect(staged.files[0].hunks[0].lines).toHaveLength(14);
    await runGit(['commit', '-m', 'update'], { cwd: repoRoot });
    const commit = await getCommitCombinedDiff(repoRoot, 'HEAD', { contextLines: 4 });
    const range = await getRangeCombinedDiff(repoRoot, 'HEAD~1', 'HEAD', { contextLines: 4 });
    expect(commit.files[0].hunks[0].lines).toHaveLength(10);
    expect(range.files[0].hunks[0].lines).toEqual(commit.files[0].hunks[0].lines);
    expect(await fs.readFile(filename, 'utf8')).toBe(after);
  });

  it('stages and unstages individual hunks cleanly', async () => {
    await fs.writeFile(path.join(repoRoot, 'a.txt'), 'line1\nline2-mod\nline3\n', 'utf8');
    const workingDiff = await getWorkingCombinedDiff(repoRoot);
    const fileA = workingDiff.files.find((f) => f.path === 'a.txt' && !f.staged);
    expect(fileA).toBeDefined();
    expect(fileA!.hunks).toHaveLength(1);

    await applyHunkAction(repoRoot, fileA!, fileA!.hunks[0], 'stage');
    const stagedDiff = await getWorkingCombinedDiff(repoRoot, { stagedOnly: true });
    const stagedA = stagedDiff.files.find((f) => f.path === 'a.txt' && f.staged);
    expect(stagedA).toBeDefined();

    await applyHunkAction(repoRoot, stagedA!, stagedA!.hunks[0], 'unstage');
    const stagedDiffAfter = await getWorkingCombinedDiff(repoRoot, { stagedOnly: true });
    expect(stagedDiffAfter.files).toHaveLength(0);
  });

  it('loads git log with 4-way filters, commit detail, range compare, tag, revert and reset', async () => {
    const baseCommit = await getLastCommit(repoRoot);
    expect(baseCommit).not.toBeNull();

    await createBranchAt(repoRoot, 'feat/log-test', 'HEAD', true);
    await fs.writeFile(path.join(repoRoot, 'c.txt'), 'alpha\nbeta\n', 'utf8');
    await commitSelectedPaths(repoRoot, {
      message: 'feat(log): add c.txt\n\ndetailed body line 1\ndetailed body line 2',
      paths: ['c.txt'],
    });
    const featCommit = await getLastCommit(repoRoot);
    expect(featCommit).not.toBeNull();
    await createTagAt(repoRoot, 'v0.1.0-test', featCommit!.hash);

    const refs = await getGitRefsSummary(repoRoot);
    expect(refs.localBranches.some((b) => b.name === 'feat/log-test' && b.isCurrent)).toBe(true);
    expect(refs.tags.some((t) => t.name === 'v0.1.0-test')).toBe(true);

    // Search by keyword
    const pageByKeyword = await getCommitLogPage(
      repoRoot,
      { search: 'add c.txt', branch: '', author: '', date: 'all', path: '' },
      { includeTotalCount: true },
    );
    expect(pageByKeyword.commits).toHaveLength(1);
    expect(pageByKeyword.commits[0].hash).toBe(featCommit!.hash);

    // Search by short hash
    const pageByHash = await getCommitLogPage(repoRoot, {
      search: featCommit!.shortHash,
      branch: '',
      author: '',
      date: 'all',
      path: '',
    });
    expect(pageByHash.commits).toHaveLength(1);
    expect(pageByHash.commits[0].hash).toBe(featCommit!.hash);

    // Commit detail & range compare
    const detail = await getCommitDetail(repoRoot, featCommit!.hash);
    expect(detail.body).toContain('detailed body line 1');
    expect(detail.files).toHaveLength(1);
    expect(detail.files[0]).toMatchObject({ path: 'c.txt', status: 'A', additions: 2 });

    const range = await getRangeCompareDetail(repoRoot, baseCommit!.hash, featCommit!.hash);
    expect(range.files).toHaveLength(1);
    expect(range.files[0].path).toBe('c.txt');

    // Revert & Reset
    await revertCommit(repoRoot, featCommit!.hash);
    const afterRevert = await getLastCommit(repoRoot);
    expect(afterRevert?.subject).toContain('Revert');

    await resetToCommit(repoRoot, featCommit!.hash, 'hard');
    const afterReset = await getLastCommit(repoRoot);
    expect(afterReset?.hash).toBe(featCommit!.hash);
  });

  it('stages and discards individual lines inside a multi-line hunk', async () => {
    await fs.writeFile(
      path.join(repoRoot, 'a.txt'),
      'line1\nline2\nadded-first\nadded-second\nline3\n',
      'utf8',
    );
    const workingDiff = await getWorkingCombinedDiff(repoRoot);
    const fileA = workingDiff.files.find((f) => f.path === 'a.txt' && !f.staged);
    expect(fileA).toBeDefined();
    const hunk = fileA!.hunks[0];
    const firstAddIdx = hunk.lines.findIndex((l) => l.content === 'added-first');
    expect(firstAddIdx).toBeGreaterThan(-1);

    // Stage only added-first
    await applyLineAction(repoRoot, fileA!, hunk, [firstAddIdx], 'stage');
    const stagedDiff = await getWorkingCombinedDiff(repoRoot, { stagedOnly: true });
    const stagedLines = stagedDiff.files[0].hunks[0].lines
      .filter((l) => l.type === 'add')
      .map((l) => l.content);
    expect(stagedLines).toEqual(['added-first']);

    // Discard only added-second from remaining working tree diff
    const remainingWorking = await getWorkingCombinedDiff(repoRoot);
    const remFileA = remainingWorking.files.find((f) => f.path === 'a.txt' && !f.staged);
    expect(remFileA).toBeDefined();
    const remHunk = remFileA!.hunks[0];
    const secondAddIdx = remHunk.lines.findIndex((l) => l.content === 'added-second');
    expect(secondAddIdx).toBeGreaterThan(-1);

    await applyLineAction(repoRoot, remFileA!, remHunk, [secondAddIdx], 'discard');
    const contentAfter = await fs.readFile(path.join(repoRoot, 'a.txt'), 'utf8');
    expect(contentAfter).toContain('added-first');
    expect(contentAfter).not.toContain('added-second');
  });

  it('copies configured ignored files when creating a new worktree', async () => {
    await fs.writeFile(path.join(repoRoot, '.gitignore'), '.clangd\n', 'utf8');
    await fs.writeFile(path.join(repoRoot, '.clangd'), 'CompileFlags:\n  Add: [-Wall]\n', 'utf8');

    const wtPath = path.join(tmpBase, 'wt-with-clangd');
    const { copiedFiles } = await addWorktree(repoRoot, wtPath, 'feat/clangd-copy', true, [
      '.clangd',
      'non-existent.file',
    ]);

    expect(copiedFiles).toEqual(['.clangd']);
    const copiedContent = await fs.readFile(path.join(wtPath, '.clangd'), 'utf8');
    expect(copiedContent).toContain('CompileFlags');

    await removeWorktree(repoRoot, wtPath, true);
  });

  it('detects merge conflict state and aborts cleanly', async () => {
    await createBranchAt(repoRoot, 'feat/conflict-branch', 'HEAD', true);
    await fs.writeFile(path.join(repoRoot, 'a.txt'), 'line1\nfrom-feat\nline3\n', 'utf8');
    await commitSelectedPaths(repoRoot, { message: 'feat: edit line2', paths: ['a.txt'] });

    await checkoutRef(repoRoot, 'main');
    await fs.writeFile(path.join(repoRoot, 'a.txt'), 'line1\nfrom-main\nline3\n', 'utf8');
    await commitSelectedPaths(repoRoot, { message: 'main: edit line2', paths: ['a.txt'] });

    const mergeRes = await runGit(['merge', 'feat/conflict-branch'], {
      cwd: repoRoot,
      allowNonZeroExit: true,
    });
    expect(mergeRes.exitCode).not.toBe(0);

    const status = await getRepoStatus(repoRoot);
    const conflictCount = status.changes.filter((c) => c.conflicted).length;
    expect(conflictCount).toBe(1);

    const opState = await detectRepoOperation(path.join(repoRoot, '.git'), conflictCount);
    expect(opState).toMatchObject({
      type: 'merge',
      canSkip: false,
      conflictCount: 1,
    });

    await runConflictOperation(repoRoot, 'merge', 'abort');
    const opAfter = await detectRepoOperation(path.join(repoRoot, '.git'), 0);
    expect(opAfter).toBeNull();
  });

  it('pushes, lists, applies, pops, and drops stashes', async () => {
    await fs.writeFile(path.join(repoRoot, 'a.txt'), 'line1\nstashed-change\nline3\n', 'utf8');
    await stashPush(repoRoot, { message: 'WIP: test stash', includeUntracked: true });

    const list1 = await listStashes(repoRoot);
    expect(list1).toHaveLength(1);
    expect(list1[0].message).toContain('WIP: test stash');

    // Working tree should now be clean
    const cleanStatus = await getRepoStatus(repoRoot);
    expect(cleanStatus.changes).toHaveLength(0);

    // Apply keeps the stash entry
    await stashApply(repoRoot, list1[0].ref);
    expect(await fs.readFile(path.join(repoRoot, 'a.txt'), 'utf8')).toContain('stashed-change');
    expect(await listStashes(repoRoot)).toHaveLength(1);

    // Drop removes it
    await stashDrop(repoRoot, list1[0].ref);
    expect(await listStashes(repoRoot)).toHaveLength(0);

    // Push again and Pop removes it while restoring changes
    await stashPush(repoRoot, { message: 'WIP: pop test' });
    const list2 = await listStashes(repoRoot);
    expect(list2).toHaveLength(1);
    await stashPop(repoRoot, list2[0].ref);
    expect(await listStashes(repoRoot)).toHaveLength(0);
    expect(await fs.readFile(path.join(repoRoot, 'a.txt'), 'utf8')).toContain('stashed-change');
  });

  it('lists, checks out, renames, merges, and deletes branches', async () => {
    const initial = await listBranches(repoRoot);
    expect(initial.localBranches).toHaveLength(1);
    expect(initial.localBranches[0]).toMatchObject({ name: 'main', isCurrent: true });
    expect(initial.localBranches[0].commitHash).toMatch(/^[0-9a-f]{40}$/);

    // Create feature branch and commit a file
    await createBranchAt(repoRoot, 'feat/branch-ui', 'HEAD', true);
    await fs.writeFile(path.join(repoRoot, 'feat.txt'), 'branch feature\n', 'utf8');
    await stagePaths(repoRoot, ['feat.txt']);
    await commitSelectedPaths(repoRoot, { message: 'feat: branch ui', paths: ['feat.txt'] });

    // Rename branch
    await renameBranch(repoRoot, 'feat/branch-ui', 'feat/branch-panel');
    const renamed = await listBranches(repoRoot);
    expect(renamed.localBranches.find((b) => b.isCurrent)?.name).toBe('feat/branch-panel');

    // Switch back to main via checkoutBranch
    const checkedOut = await checkoutBranch(repoRoot, 'main');
    expect(checkedOut).toBe('main');
    const onMain = await listBranches(repoRoot);
    expect(onMain.localBranches.find((b) => b.isCurrent)?.name).toBe('main');

    // Merge feat/branch-panel into main
    await mergeBranch(repoRoot, 'feat/branch-panel');
    expect(await fs.readFile(path.join(repoRoot, 'feat.txt'), 'utf8')).toContain('branch feature');

    // Delete merged branch
    await deleteBranch(repoRoot, 'feat/branch-panel');
    const afterDelete = await listBranches(repoRoot);
    expect(afterDelete.localBranches.map((b) => b.name)).toEqual(['main']);
  });

  it('loads sidebar timeline commits and resolves base branch merge-base', async () => {
    const mainHead = await getLastCommit(repoRoot);
    expect(mainHead).not.toBeNull();

    await createBranchAt(repoRoot, 'feat/timeline-demo', 'HEAD', true);
    await fs.writeFile(path.join(repoRoot, 'tl1.txt'), 'one\n', 'utf8');
    await stagePaths(repoRoot, ['tl1.txt']);
    await commitSelectedPaths(repoRoot, { message: 'feat: timeline commit 1', paths: ['tl1.txt'] });

    await fs.writeFile(path.join(repoRoot, 'tl2.txt'), 'two\n', 'utf8');
    await stagePaths(repoRoot, ['tl2.txt']);
    await commitSelectedPaths(repoRoot, { message: 'feat: timeline commit 2', paths: ['tl2.txt'] });

    const page = await getTimelineLogPage(repoRoot, { scope: 'auto', limit: 20 });
    expect(page.commits).toHaveLength(3);
    expect(page.commits[0].subject).toBe('feat: timeline commit 2');
    expect(page.commits[0].refs.some((r) => r.name === 'feat/timeline-demo' && r.isCurrent)).toBe(
      true,
    );
    expect(page.commits[2].hash).toBe(mainHead!.hash);

    const baseHash = await resolveTimelineBaseCommit(repoRoot, 'feat/timeline-demo', null);
    expect(baseHash).toBe(mainHead!.hash);
  });

  it('tracks file history across renames, line history (-L), snapshot reads, and restore', async () => {
    await fs.writeFile(
      path.join(repoRoot, 'pid.hpp'),
      'float kp = 1.0f;\nfloat ki = 0.1f;\nfloat kd = 0.0f;\n',
      'utf8',
    );
    await commitSelectedPaths(repoRoot, { message: 'feat: add pid header', paths: ['pid.hpp'] });
    const firstCommit = await getLastCommit(repoRoot);

    await fs.writeFile(
      path.join(repoRoot, 'pid.hpp'),
      'float kp = 2.5f;\nfloat ki = 0.1f;\nfloat kd = 0.05f;\n',
      'utf8',
    );
    await commitSelectedPaths(repoRoot, { message: 'tune: adjust kp and kd', paths: ['pid.hpp'] });

    // Rename pid.hpp -> chassis_pid.hpp
    await runGit(['mv', 'pid.hpp', 'chassis_pid.hpp'], { cwd: repoRoot });
    await runGit(['commit', '-m', 'refactor: rename pid header'], { cwd: repoRoot });

    const history = await getFileHistoryPage(repoRoot, 'chassis_pid.hpp', { limit: 10 });
    expect(history.hasMore).toBe(false);
    expect(history.items).toHaveLength(3);
    expect(history.items[0]).toMatchObject({
      status: 'R',
      origPath: 'pid.hpp',
      pathAtCommit: 'chassis_pid.hpp',
      subject: 'refactor: rename pid header',
    });
    expect(history.items[1]).toMatchObject({
      status: 'M',
      pathAtCommit: 'pid.hpp',
      additions: 2,
      deletions: 2,
      subject: 'tune: adjust kp and kd',
    });
    expect(history.items[2]).toMatchObject({
      status: 'A',
      pathAtCommit: 'pid.hpp',
      additions: 3,
      deletions: 0,
    });

    // Line history (-L) for line 1 (kp)
    const lineHist = await getLineHistory(repoRoot, 'chassis_pid.hpp', 1, 1);
    expect(lineHist.length).toBeGreaterThanOrEqual(2);
    expect(lineHist[0].subject).toBe('tune: adjust kp and kd');
    expect(lineHist[0].diffLines.some((l) => l.type === 'add' && l.text.includes('2.5f'))).toBe(
      true,
    );

    // Read snapshot from before the rename
    const oldSnap = await getFileContentAtCommit(repoRoot, firstCommit!.hash, 'pid.hpp');
    expect(oldSnap).toContain('kp = 1.0f');

    // Restore current renamed file to its first commit content
    await restoreFileToCommit(repoRoot, firstCommit!.hash, 'pid.hpp', 'chassis_pid.hpp');
    const restored = await fs.readFile(path.join(repoRoot, 'chassis_pid.hpp'), 'utf8');
    expect(restored).toBe(oldSnap);
  });
});
