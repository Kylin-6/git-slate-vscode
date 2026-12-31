import type { DagEdge, DagRowLayout, GitLogRefBadge } from '../shared/protocol.js';

interface BranchTip {
  name: string;
  commitHash: string;
}

export interface BranchTips {
  localBranches: BranchTip[];
  remoteBranches: BranchTip[];
}

export interface DagInputCommit {
  hash: string;
  parents: string[];
  refs?: GitLogRefBadge[];
}

interface ActiveLane {
  commitHash: string;
  colorIndex: number;
}

const DEFAULT_PINS = ['main', 'master', 'develop'];
const PALETTE_SIZE = 8;

function branchColor(name: string, pins: string[]): number {
  const primary = pins.indexOf(name);
  if (primary >= 0) return primary;
  let hash = 0;
  for (const ch of name) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) | 0;
  return pins.length + ((hash >>> 0) % (PALETTE_SIZE - pins.length));
}

// Follow first parents only. When two branches share history the higher-priority
// branch owns the common ancestor and the other lane joins it at that commit.
function branchTracks(commits: DagInputCommit[], pins: string[], known?: BranchTips) {
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const local = new Map<string, string>();
  const remote = new Map<string, string>();
  // A long feature branch can fill the first page before the primary tip appears.
  for (const b of known?.localBranches ?? []) {
    if (pins.includes(b.name)) local.set(b.name, b.commitHash);
  }
  for (const b of known?.remoteBranches ?? []) {
    const name = b.name.replace(/^[^/]+\//, '');
    if (pins.includes(name) && (!remote.has(name) || b.name.startsWith('origin/'))) remote.set(name, b.commitHash);
  }
  const colors = new Map<string, number>();
  for (const c of commits) {
    for (const ref of c.refs ?? []) {
      if (ref.type !== 'local' && ref.type !== 'remote') continue;
      const name = ref.type === 'local' ? ref.name : ref.name.replace(/^[^/]+\//, '');
      if (ref.type === 'local') local.set(name, c.hash);
      else if (!remote.has(name) || ref.name.startsWith('origin/')) remote.set(name, c.hash);
      if (!colors.has(c.hash) || ref.type === 'local') colors.set(c.hash, branchColor(name, pins));
    }
  }

  const tracks = new Map<string, number>();
  const tips = new Set<string>();
  for (const name of pins) {
    let hash = local.get(name) ?? remote.get(name);
    if (!hash || tracks.has(hash)) continue;
    const lane = tips.size;
    tips.add(hash);
    while (hash && !tracks.has(hash)) {
      tracks.set(hash, lane);
      colors.set(hash, branchColor(name, pins));
      hash = byHash.get(hash)?.parents[0];
    }
  }
  return { tracks, tips, colors, byHash };
}

/** Each row describes its top and bottom edges independently for virtualization. */
export function computeDagLayout(
  commits: DagInputCommit[], hideMissingParents = false, known?: BranchTips, pinnedBranches = DEFAULT_PINS,
): DagRowLayout[] {
  const { tracks, tips, colors, byHash } = branchTracks(commits, pinnedBranches, known);
  const layouts: DagRowLayout[] = [];
  let lanes: Array<ActiveLane | undefined> = [];
  let nextColor = tips.size;
  const freeLane = (active: typeof lanes) => {
    let i = tips.size;
    while (active[i]) i++;
    return i;
  };

  for (const commit of commits) {
    const pin = tracks.get(commit.hash);
    const matching = lanes.findIndex((l) => l?.commitHash === commit.hash);
    const lane = pin ?? (matching >= 0 ? matching : freeLane(lanes));
    const colorIndex = colors.get(commit.hash) ?? lanes[matching]?.colorIndex ?? nextColor++ % PALETTE_SIZE;
    const incoming: DagEdge[] = [];
    const outgoing: DagEdge[] = [];
    const passThrough: DagEdge[] = [];
    const next: typeof lanes = [];
    const parents = hideMissingParents ? commit.parents.filter((p) => byHash.has(p)) : commit.parents;

    for (let i = 0; i < lanes.length; i++) {
      const entry = lanes[i];
      if (!entry) continue;
      if (entry.commitHash === commit.hash) {
        incoming.push({ fromLane: i, toLane: lane, colorIndex: entry.colorIndex });
      } else {
        let to = i;
        while (to > tips.size && !next[to - 1] && !(parents.length && to - 1 === lane)) to--;
        next[to] = entry;
        passThrough.push({ fromLane: i, toLane: to, colorIndex: entry.colorIndex });
      }
    }

    for (const [index, parent] of parents.entries()) {
      const first = index === 0;
      const targetPin = tracks.get(parent);
      // A side branch can point deep into a still-busy pinned chain. Keep its
      // edge separate until the actual common ancestor instead of overwriting it.
      const followsPin = targetPin !== undefined && ((first && pin === targetPin) || tips.has(parent));
      let to = followsPin ? targetPin : next.findIndex((l) => l?.commitHash === parent);
      if (to < 0) {
        to = first && pin !== undefined && !next[lane] ? lane : freeLane(next);
      }
      const color = next[to]?.colorIndex ??
        (targetPin !== undefined && !followsPin ? colorIndex : colors.get(parent)) ??
        (first ? colorIndex : nextColor++ % PALETTE_SIZE);
      next[to] = { commitHash: parent, colorIndex: color };
      outgoing.push({ fromLane: lane, toLane: to, colorIndex: first ? colorIndex : color });
    }

    layouts.push({
      lane, colorIndex, incoming, outgoing, passThrough,
      maxLanes: Math.max(lane + 1, lanes.length, next.length),
    });
    lanes = next;
  }
  return layouts;
}
