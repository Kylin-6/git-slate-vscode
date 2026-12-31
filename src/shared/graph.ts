import type { GitLogCommitRow } from './protocol.js';

// Keep every node in the visible gutter when a merge has more lanes than fit.
export function laneStep(count: number, capacity: number, normal: number): number {
  return count > capacity ? normal * (capacity - 1) / (count - 1) : normal;
}

export function branchHistory(rows: GitLogCommitRow[], tip: string): Set<string> {
  const seen = new Set([tip]);
  // Git log always supplies children before their parents (--topo-order).
  for (const row of rows) {
    if (seen.has(row.hash)) for (const parent of row.parents) seen.add(parent);
  }
  return seen;
}

function straight(row: GitLogCommitRow): boolean {
  const { dag } = row;
  return !row.refs.length && row.parents.length === 1 &&
    dag.incoming.length === 1 && dag.incoming[0].fromLane === dag.lane &&
    dag.outgoing.length === 1 && dag.outgoing[0].toLane === dag.lane &&
    dag.passThrough.every((e) => e.fromLane === e.toLane);
}

/** A folded row must have the same lane connections at both ends of the run. */
export function foldHistory(rows: GitLogCommitRow[], expanded: Set<string>, focus?: string | null) {
  const commits: GitLogCommitRow[] = [];
  const counts = new Map<string, number>();
  for (let i = 0; i < rows.length;) {
    const first = rows[i];
    let end = i + 1;
    if (first.hash !== focus && straight(first)) {
      while (end < rows.length && rows[end].hash !== focus && rows[end - 1].parents[0] === rows[end].hash && straight(rows[end])) end++;
    }
    if (end - i >= 3 && !expanded.has(first.hash)) {
      counts.set(first.hash, end - i);
      commits.push(first);
    } else {
      for (let j = i; j < end; j++) commits.push(rows[j]);
    }
    i = end;
  }
  return { commits, counts };
}
