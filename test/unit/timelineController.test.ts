import { expect, it, vi } from 'vitest';
import { getTimelineLogPage, type TimelineLogPageResult } from '../../src/git/log.js';
import { TimelineController } from '../../src/views/timelineController.js';
import type { GitLogCommitRow } from '../../src/shared/protocol.js';

vi.mock('vscode', () => ({ workspace: { getConfiguration: () => ({
  get: (key: string) => key === 'performance.largeRepository' ? true : ['trunk'],
}) } }));
vi.mock('../../src/git/log.js', () => ({ getTimelineLogPage: vi.fn() }));

it('ignores a late page from the previous repository and releases the loading state', async () => {
  const controller = new TimelineController(() => {}, () => 'all');
  const page = (hash: string): TimelineLogPageResult => ({
    commits: [{ hash } as GitLogCommitRow], hasMore: true,
  });
  let finish!: () => void;
  vi.mocked(getTimelineLogPage)
    .mockResolvedValueOnce(page('old'))
    .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(page('late')); }))
    .mockResolvedValueOnce(page('new'));
  await controller.reload('/old', null);
  const loading = controller.loadMore('/old', null);
  expect(getTimelineLogPage).toHaveBeenCalledWith('/old', expect.objectContaining({ limit: 40, pinnedBranches: ['trunk'] }));
  expect(getTimelineLogPage).toHaveBeenCalledWith('/old', expect.objectContaining({ limit: 41, pinnedBranches: ['trunk'], previous: [{ hash: 'old' }] }));
  controller.resetForRepoSwitch();
  await controller.reload('/new', null);
  finish();
  await loading;
  expect(controller.getState()).toMatchObject({ commits: [{ hash: 'new' }], loadingMore: false });
  controller.dispose();
});
