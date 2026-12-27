import { describe, expect, it } from 'vitest';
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
