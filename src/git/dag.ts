import type { DagEdge, DagRowLayout } from '../shared/protocol.js';

export interface DagInputCommit {
  hash: string;
  parents: string[];
}

interface ActiveLane {
  commitHash: string;
  colorIndex: number;
}

const PALETTE_SIZE = 8;

/**
 * Pure, deterministic DAG lane layout algorithm.
 * Produces per-row SVG edge instructions (incoming, outgoing, passThrough)
 * so virtualized rows can render independently at O(1) cost.
 */
export function computeDagLayout(commits: DagInputCommit[]): DagRowLayout[] {
  const layouts: DagRowLayout[] = [];
  let lanes: Array<ActiveLane | null> = [];
  let nextColor = 0;

  const allocColor = () => {
    const c = nextColor % PALETTE_SIZE;
    nextColor += 1;
    return c;
  };

  const findFreeLane = (arr: Array<ActiveLane | null>): number => {
    const idx = arr.indexOf(null);
    return idx === -1 ? arr.length : idx;
  };

  for (const commit of commits) {
    // 1. Find all existing lanes pointing to this commit
    const matchingIndices: number[] = [];
    for (let i = 0; i < lanes.length; i++) {
      if (lanes[i]?.commitHash === commit.hash) {
        matchingIndices.push(i);
      }
    }

    let commitLane: number;
    let commitColor: number;
    const incoming: DagEdge[] = [];

    if (matchingIndices.length > 0) {
      commitLane = matchingIndices[0];
      commitColor = lanes[commitLane]!.colorIndex;
      for (const idx of matchingIndices) {
        incoming.push({
          fromLane: idx,
          toLane: commitLane,
          colorIndex: lanes[idx]!.colorIndex,
        });
      }
    } else {
      // Branch tip / disconnected head not yet tracked
      commitLane = findFreeLane(lanes);
      commitColor = allocColor();
      if (commitLane === lanes.length) {
        lanes.push({ commitHash: commit.hash, colorIndex: commitColor });
      } else {
        lanes[commitLane] = { commitHash: commit.hash, colorIndex: commitColor };
      }
    }

    // 2. Build next lanes state: start by keeping non-matching active lanes
    const matchingSet = new Set(matchingIndices);
    const nextLanes: Array<ActiveLane | null> = [];
    const passThrough: DagEdge[] = [];

    // First preserve positions of active lanes that are NOT this commit,
    // compacting empty slots freed by merged duplicate lanes where possible.
    const surviving: Array<{ oldLane: number; laneObj: ActiveLane }> = [];
    for (let i = 0; i < lanes.length; i++) {
      const obj = lanes[i];
      if (!obj || matchingSet.has(i)) {
        continue;
      }
      surviving.push({ oldLane: i, laneObj: obj });
    }

    // Reserve commitLane slot for first parent if we have parents
    const reservedForFirstParent = commit.parents.length > 0;
    const outgoing: DagEdge[] = [];

    // Place surviving lanes, keeping their column if < commitLane or compacting gently
    // To keep lines straight and readable, keep lane index unless it exceeds compact bound
    const occupied = new Set<number>();
    if (reservedForFirstParent) {
      occupied.add(commitLane);
    }

    for (const s of surviving) {
      let targetLane = s.oldLane;
      // Gently shift left into empty lanes if previous columns were freed
      while (targetLane > 0 && !occupied.has(targetLane - 1)) {
        // Only shift left if there is a gap right next to it and it doesn't cross commitLane awkwardly
        if (targetLane - 1 === commitLane && reservedForFirstParent) {
          break;
        }
        targetLane -= 1;
      }
      occupied.add(targetLane);
      while (nextLanes.length <= targetLane) {
        nextLanes.push(null);
      }
      nextLanes[targetLane] = s.laneObj;
      passThrough.push({
        fromLane: s.oldLane,
        toLane: targetLane,
        colorIndex: s.laneObj.colorIndex,
      });
    }

    // 3. Connect commit to its parents
    commit.parents.forEach((parentHash, pIdx) => {
      // Check if another active lane already targets this parentHash
      const existingParentLane = nextLanes.findIndex((l) => l?.commitHash === parentHash);

      if (pIdx === 0) {
        if (existingParentLane !== -1) {
          // Merge into existing lane targeting same parent
          outgoing.push({
            fromLane: commitLane,
            toLane: existingParentLane,
            colorIndex: commitColor,
          });
        } else {
          // Continue straight down in commitLane
          while (nextLanes.length <= commitLane) {
            nextLanes.push(null);
          }
          nextLanes[commitLane] = { commitHash: parentHash, colorIndex: commitColor };
          occupied.add(commitLane);
          outgoing.push({
            fromLane: commitLane,
            toLane: commitLane,
            colorIndex: commitColor,
          });
        }
      } else {
        // Secondary parent (merge commit / octopus merge)
        if (existingParentLane !== -1) {
          outgoing.push({
            fromLane: commitLane,
            toLane: existingParentLane,
            colorIndex: nextLanes[existingParentLane]!.colorIndex,
          });
        } else {
          const newLane = findFreeLane(nextLanes);
          const branchColor = allocColor();
          while (nextLanes.length <= newLane) {
            nextLanes.push(null);
          }
          nextLanes[newLane] = { commitHash: parentHash, colorIndex: branchColor };
          occupied.add(newLane);
          outgoing.push({
            fromLane: commitLane,
            toLane: newLane,
            colorIndex: branchColor,
          });
        }
      }
    });

    // Trim trailing nulls
    while (nextLanes.length > 0 && nextLanes[nextLanes.length - 1] === null) {
      nextLanes.pop();
    }

    let maxLaneIdx = commitLane;
    for (const e of incoming) {
      maxLaneIdx = Math.max(maxLaneIdx, e.fromLane, e.toLane);
    }
    for (const e of outgoing) {
      maxLaneIdx = Math.max(maxLaneIdx, e.fromLane, e.toLane);
    }
    for (const e of passThrough) {
      maxLaneIdx = Math.max(maxLaneIdx, e.fromLane, e.toLane);
    }

    layouts.push({
      lane: commitLane,
      colorIndex: commitColor,
      maxLanes: maxLaneIdx + 1,
      incoming,
      outgoing,
      passThrough,
    });

    lanes = nextLanes;
  }

  return layouts;
}
