import { laneStep } from '../../../src/shared/graph';
import type { DagRowLayout } from '../../../src/shared/protocol';

const LANE_COLORS = [
  'var(--wg-dag-0, #569cd6)',
  'var(--wg-dag-1, #73c991)',
  'var(--wg-dag-2, #4ec9b0)',
  'var(--wg-dag-3, #e2c08d)',
  'var(--wg-dag-4, #c586c0)',
  'var(--wg-dag-5, #f48771)',
  'var(--wg-dag-6, #d7ba7d)',
  'var(--wg-dag-7, #75beff)',
];

export const ROW_HEIGHT = 24;
const LANE_WIDTH = 12;
const LEFT_PAD = 10;

function colorOf(idx: number): string {
  return LANE_COLORS[((idx % LANE_COLORS.length) + LANE_COLORS.length) % LANE_COLORS.length];
}

export function DagCell({
  dag,
  widthLanes,
  isHead = false,
  isMerge,
  isSelected,
}: {
  dag: DagRowLayout;
  widthLanes: number;
  isHead?: boolean;
  isMerge: boolean;
  isSelected: boolean;
}) {
  const step = laneStep(Math.max(widthLanes, dag.maxLanes), 10, LANE_WIDTH);
  const laneX = (lane: number) => LEFT_PAD + lane * step;
  const cy = ROW_HEIGHT / 2;
  const cx = laneX(dag.lane);
  const clampedLanes = Math.max(1, Math.min(10, Math.max(widthLanes, dag.maxLanes)));
  const svgWidth = LEFT_PAD * 2 + (clampedLanes - 1) * LANE_WIDTH + 6;
  const nodeColor = colorOf(dag.colorIndex);

  return (
    <svg
      class="wg-dag-svg"
      width={svgWidth}
      height={ROW_HEIGHT}
      viewBox={`0 0 ${svgWidth} ${ROW_HEIGHT}`}
      aria-hidden="true"
    >
      {/* Pass-through vertical / shifting lanes */}
      {dag.passThrough.map((edge, idx) => {
        const x1 = laneX(edge.fromLane);
        const x2 = laneX(edge.toLane);
        const d =
          x1 === x2
            ? `M ${x1} 0 L ${x2} ${ROW_HEIGHT}`
            : `M ${x1} 0 C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${ROW_HEIGHT}`;
        return (
          <path
            key={`p-${idx}`}
            d={d}
            fill="none"
            stroke={colorOf(edge.colorIndex)}
            stroke-width="1.5"
            stroke-linecap="round"
            opacity="0.65"
          />
        );
      })}

      {/* Incoming edges from upper half to node center */}
      {dag.incoming.map((edge, idx) => {
        const x1 = laneX(edge.fromLane);
        const x2 = laneX(edge.toLane);
        const d =
          x1 === x2
            ? `M ${x1} 0 L ${x2} ${cy}`
            : `M ${x1} 0 C ${x1} ${cy * 0.65}, ${x2} ${cy * 0.35}, ${x2} ${cy}`;
        return (
          <path
            key={`i-${idx}`}
            d={d}
            fill="none"
            stroke={colorOf(edge.colorIndex)}
            stroke-width="1.5"
            stroke-linecap="round"
          />
        );
      })}

      {/* Outgoing edges from node center to lower half */}
      {dag.outgoing.map((edge, idx) => {
        const x1 = laneX(edge.fromLane);
        const x2 = laneX(edge.toLane);
        const d =
          x1 === x2
            ? `M ${x1} ${cy} L ${x2} ${ROW_HEIGHT}`
            : `M ${x1} ${cy} C ${x1} ${cy + cy * 0.65}, ${x2} ${cy + cy * 0.35}, ${x2} ${ROW_HEIGHT}`;
        return (
          <path
            key={`o-${idx}`}
            d={d}
            fill="none"
            stroke={colorOf(edge.colorIndex)}
            stroke-width="1.5"
            stroke-linecap="round"
          />
        );
      })}

      {/* Clean background halo separating rail lines from node dot */}
      <circle class="wg-dag-node-halo" cx={cx} cy={cy} r={isHead ? 5.6 : 5.0} />

      {/* Selection ring */}
      {isSelected && (
        <circle cx={cx} cy={cy} r={5.8} fill="none" stroke={nodeColor} stroke-width="1.2" opacity="0.55" />
      )}

      {/* Commit node */}
      {isHead ? (
        <circle
          cx={cx}
          cy={cy}
          r={4.0}
          class="wg-dag-node-halo"
          stroke={nodeColor}
          stroke-width="1.9"
        />
      ) : isMerge ? (
        <>
          <circle
            cx={cx}
            cy={cy}
            r={3.8}
            class="wg-dag-node-halo"
            stroke={nodeColor}
            stroke-width="1.7"
          />
          <circle cx={cx} cy={cy} r={1.5} fill={nodeColor} />
        </>
      ) : (
        <circle cx={cx} cy={cy} r={3.4} fill={nodeColor} />
      )}
    </svg>
  );
}
