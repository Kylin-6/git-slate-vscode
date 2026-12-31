import { describe, expect, it } from 'vitest';
import { branchHistory, foldHistory, laneStep } from '../../src/shared/graph.js';
import { computeDagLayout } from '../../src/git/dag.js';

describe('computeDagLayout', () => {
  it('keeps linear history on lane 0 with single color', () => {
    const layouts = computeDagLayout([
      { hash: 'c3', parents: ['c2'] },
      { hash: 'c2', parents: ['c1'] },
      { hash: 'c1', parents: [] },
    ]);

    expect(layouts).toHaveLength(3);
    expect(layouts.map((l) => l.lane)).toEqual([0, 0, 0]);
    expect(layouts[0].colorIndex).toBe(layouts[1].colorIndex);
    expect(layouts[1].colorIndex).toBe(layouts[2].colorIndex);
    expect(layouts[0].incoming).toHaveLength(0);
    expect(layouts[0].outgoing).toEqual([{ fromLane: 0, toLane: 0, colorIndex: 0 }]);
    expect(layouts[2].outgoing).toHaveLength(0);
  });

  it('keeps main and develop pinned when side branches appear first', () => {
    const tip = (hash: string, parent: string, name: string) =>
      ({ hash, parents: [parent], refs: [{ type: 'local' as const, name }] });
    const commits = [
      tip('f', 'base', 'fix/motor'),
      tip('d', 'd1', 'develop'),
      tip('m', 'm1', 'main'),
      { hash: 'm1', parents: ['base'] },
      { hash: 'd1', parents: ['base'] },
      { hash: 'base', parents: [] },
    ];
    const rows = computeDagLayout(commits);
    expect(rows.map((r) => r.lane)).toEqual([2, 1, 0, 0, 1, 0]);
    const custom = computeDagLayout(commits, false, undefined, ['develop', 'fix/motor']);
    expect(custom.map((r) => r.lane).slice(0, 3)).toEqual([1, 0, 2]);
    expect(computeDagLayout(commits, false, undefined, [])[0].lane).toBe(0);
    expect(rows[0].passThrough).toHaveLength(0);
    expect(rows[5].incoming.length).toBeGreaterThan(1);
    expect(rows[5].passThrough).toHaveLength(0);
    expect(rows[2].colorIndex).toBe(rows[5].colorIndex);
    expect(rows[0].colorIndex).toBe(computeDagLayout([commits[1], commits[0]])[1].colorIndex);
    for (let i = 1; i < rows.length; i++) {
      const before = rows[i - 1], now = rows[i];
      const bottom = new Set([...before.outgoing, ...before.passThrough].map((e) => e.toLane));
      const top = new Set([...now.incoming, ...now.passThrough].map((e) => e.fromLane));
      expect(top).toEqual(bottom);
    }
  });

  it('reserves the main lane before its tip enters the loaded page', () => {
    const page = [{ hash: 'feature', parents: ['base'], refs: [{ name: 'fix', type: 'local' as const }] }];
    const branches = { localBranches: [{ name: 'main', commitHash: 'base' }], remoteBranches: [] };
    const partial = computeDagLayout(page, false, branches);
    const next = computeDagLayout([...page, { hash: 'base', parents: [], refs: [{ name: 'main', type: 'local' }] }]);
    expect(partial[0].lane).toBe(1);
    expect(partial[0]).toEqual(next[0]);
  });

  it('pins a remote-only primary branch and hides phantom lines for filtered history', () => {
    const commits = [
      { hash: 'other', parents: ['hidden'] },
      { hash: 'master', parents: ['base'], refs: [{ type: 'remote' as const, name: 'origin/master' }] },
      { hash: 'base', parents: [] },
    ];
    const rows = computeDagLayout(commits, true);
    expect(rows[0].outgoing).toEqual([]);
    expect(rows[1].passThrough).toEqual([]);
    expect(rows.map((r) => r.lane)).toEqual([1, 0, 0]);
  });

  it('traces both sides of merges and only folds unlabelled linear runs', () => {
    const raw = ['m', 'f', 'a', 'b', 'c', 'd', 'e', 'root'].map((hash, i, all) => ({
      hash, parents: hash === 'm' ? ['a', 'f'] : hash === 'f' ? ['root'] : all.slice(i + 1, i + 2),
      refs: [], subject: '', shortHash: hash, author: '', authorMail: '', timestamp: 0, relativeTime: '',
    }));
    const layout = computeDagLayout(raw);
    const rows = raw.map((r, i) => ({ ...r, dag: layout[i] }));
    expect(branchHistory(rows, 'm').size).toBe(8);
    expect(branchHistory(rows, 'f')).toEqual(new Set(['f', 'root']));
    const folded = foldHistory(rows, new Set());
    expect(folded.counts.size).toBe(1);
    expect(foldHistory(rows, new Set(folded.counts.keys())).commits).toEqual(rows);
  });

  it('keeps the outermost lane visible without changing ordinary spacing', () => {
    expect(laneStep(3, 6, 11)).toBe(11);
    expect(laneStep(14, 6, 11) * 13).toBeCloseTo(55);
    expect(laneStep(20, 10, 12) * 19).toBeCloseTo(108);
  });

  it('handles merge commit branching and reconverging cleanly', () => {
    // m merges main (c2) and feat (f1), both descending from c1
    const layouts = computeDagLayout([
      { hash: 'm', parents: ['c2', 'f1'] },
      { hash: 'f1', parents: ['c1'] },
      { hash: 'c2', parents: ['c1'] },
      { hash: 'c1', parents: [] },
    ]);

    expect(layouts[0].lane).toBe(0);
    expect(layouts[0].outgoing).toHaveLength(2);
    expect(layouts[0].outgoing[0].toLane).toBe(0);
    expect(layouts[0].outgoing[1].toLane).toBe(1);

    // f1 sits on lane 1 while c2 passes through lane 0
    expect(layouts[1].lane).toBe(1);
    expect(layouts[1].passThrough).toHaveLength(1);
    expect(layouts[1].passThrough[0].fromLane).toBe(0);

    // c2 on lane 0 merges its outgoing edge into c1's lane
    expect(layouts[2].lane).toBe(0);
    expect(layouts[2].outgoing).toHaveLength(1);

    // c1 is root
    expect(layouts[3].outgoing).toHaveLength(0);
  });

  it('supports octopus merge (3+ parents) and disconnected heads', () => {
    const layouts = computeDagLayout([
      { hash: 'octo', parents: ['p1', 'p2', 'p3'] },
      { hash: 'orphan', parents: [] },
      { hash: 'p3', parents: ['base'] },
      { hash: 'p2', parents: ['base'] },
      { hash: 'p1', parents: ['base'] },
      { hash: 'base', parents: [] },
    ]);

    expect(layouts[0].outgoing).toHaveLength(3);
    expect(layouts[0].maxLanes).toBeGreaterThanOrEqual(3);
    // Disconnected head gets its own free lane without crashing
    expect(layouts[1].incoming).toHaveLength(0);
    expect(layouts[1].outgoing).toHaveLength(0);
    expect(layouts[5].outgoing).toHaveLength(0);
  });
});
