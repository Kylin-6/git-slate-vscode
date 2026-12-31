import { describe, expect, it, vi } from 'vitest';
import { BlameCache } from '../../src/git/blame.js';
import { runGit, type GitRunResult } from '../../src/git/runner.js';

vi.mock('../../src/git/runner.js', () => ({ runGit: vi.fn() }));

describe('BlameCache', () => {
  it.each(['file', 'repo', 'all'])('ignores stale loads after %s invalidation', async (scope) => {
    const cache = new BlameCache();
    const git = vi.mocked(runGit).mockReset();
    const path = '/repo/file.ts';
    const readText = vi.fn(() => 'contents');
    let finishOld!: (result: GitRunResult) => void;
    let finishNew!: (result: GitRunResult) => void;
    git.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
    git.mockImplementationOnce(() => new Promise((resolve) => { finishNew = resolve; }));

    const old = cache.loadFile('/repo', path);
    if (scope === 'file') cache.invalidateFile(path);
    if (scope === 'repo') cache.invalidateRepo('/repo');
    if (scope === 'all') cache.clear();
    const fresh = cache.loadFile('/repo', path, readText);

    finishOld({ stdout: '', stderr: '', exitCode: 1 });
    await old;
    expect(cache.getCachedFile(path)).toBeUndefined();
    const same = cache.loadFile('/repo', path, readText);
    expect(git).toHaveBeenCalledTimes(2);
    expect(readText).toHaveBeenCalledTimes(1);
    finishNew({ stdout: '', stderr: '', exitCode: 0 });
    expect(await same).toBe(await fresh);
    expect(cache.getCachedFile(path)).toBe(await fresh);
  });
});
