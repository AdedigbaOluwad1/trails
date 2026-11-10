import { useId, type ComponentType, type ReactNode } from 'react';
import { cn } from '~/lib/cn';

export interface MarkProps {
  size?: number;
  className?: string;
  animated?: boolean;
}

const round = (value: number) => Math.round(value * 100) / 100;

function diamond(cx: number, cy: number, r: number) {
  return `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;
}

function diamondPath(cx: number, cy: number, r: number) {
  return `M${cx} ${cy - r}L${cx + r} ${cy}L${cx} ${cy + r}L${cx - r} ${cy}Z`;
}

function bar(x1: number, y1: number, x2: number, y2: number, width: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  const nx = (-dy / length) * (width / 2);
  const ny = (dx / length) * (width / 2);
  return [
    [x1 + nx, y1 + ny],
    [x2 + nx, y2 + ny],
    [x2 - nx, y2 - ny],
    [x1 - nx, y1 - ny],
  ]
    .map(([x, y]) => `${round(x!)},${round(y!)}`)
    .join(' ');
}

function createMark(Shape: () => ReactNode, name: string): ComponentType<MarkProps> {
  function Mark({ size = 64, className, animated = false }: MarkProps) {
    const id = useId();
    const shapeId = `${id}-shape`;
    const maskId = `${id}-mask`;
    const gradientId = `${id}-tail`;

    return (
      <svg
        viewBox="0 0 64 64"
        width={size}
        height={size}
        aria-hidden="true"
        className={cn('shrink-0 overflow-visible', className)}
      >
        <defs>
          <g id={shapeId}>
            <Shape />
          </g>
          {animated ? (
            <>
              <linearGradient
                id={gradientId}
                gradientUnits="userSpaceOnUse"
                x1="0"
                y1="0"
                x2="48"
                y2="0"
              >
                <stop offset="0" stopColor="#fff" stopOpacity="0" />
                <stop offset="1" stopColor="#fff" stopOpacity="1" />
              </linearGradient>
              <mask id={maskId} maskUnits="userSpaceOnUse" x="-40" y="-40" width="144" height="144">
                <g transform="rotate(-45 32 32)">
                  <rect
                    className="trail-sweep"
                    x="0"
                    y="-48"
                    width="48"
                    height="190"
                    fill={`url(#${gradientId})`}
                  />
                </g>
              </mask>
            </>
          ) : null}
        </defs>
        <use href={`#${shapeId}`} className={animated ? 'fill-signal-soft' : 'fill-current'} />
        {animated ? (
          <use href={`#${shapeId}`} className="fill-signal" mask={`url(#${maskId})`} />
        ) : null}
      </svg>
    );
  }
  Mark.displayName = name;
  return Mark;
}

const CHAIN_NODES = [
  { x: 10, y: 54, r: 6 },
  { x: 25, y: 39, r: 6 },
  { x: 40, y: 24, r: 6 },
  { x: 53, y: 11, r: 9 },
] as const;

export const ChainMark = createMark(function Shape() {
  return (
    <>
      {CHAIN_NODES.map((node) => (
        <polygon key={node.x} points={diamond(node.x, node.y, node.r)} />
      ))}
      {CHAIN_NODES.slice(0, -1).map((node, index) => {
        const next = CHAIN_NODES[index + 1]!;
        const inset = (radius: number) => radius * 0.7071 + 1.2;
        const step = Math.SQRT1_2;
        return (
          <polygon
            key={`bar-${node.x}`}
            points={bar(
              node.x + inset(node.r) * step,
              node.y - inset(node.r) * step,
              next.x - inset(next.r) * step,
              next.y + inset(next.r) * step,
              3.6,
            )}
          />
        );
      })}
    </>
  );
}, 'ChainMark');

export const CometMark = createMark(function Shape() {
  return (
    <>
      <polygon points={diamond(44, 20, 17)} />
      <polygon points={diamond(28, 36, 11)} fillOpacity="0.6" />
      <polygon points={diamond(16, 48, 7)} fillOpacity="0.38" />
      <polygon points={diamond(8, 56, 4)} fillOpacity="0.22" />
    </>
  );
}, 'CometMark');

const LINK_OUTER = 20;
const LINK_INNER = 11;
const LINK_A = { cx: 22, cy: 35 } as const;
const LINK_B = { cx: 42, cy: 29 } as const;
const LINK_STATIC = [LINK_A, LINK_B]
  .map(({ cx, cy }) => `${diamondPath(cx, cy, LINK_OUTER)}${diamondPath(cx, cy, LINK_INNER)}`)
  .join('');

function LinkRing({ cx, cy, className }: { cx: number; cy: number; className?: string }) {
  return (
    <path
      fillRule="evenodd"
      d={`${diamondPath(cx, cy, LINK_OUTER)}${diamondPath(cx, cy, LINK_INNER)}`}
      className={className}
    />
  );
}

export function LinkMark({ size = 64, className, animated = false }: MarkProps) {
  const id = useId();
  const overlapId = `${id}-overlap`;
  const crossId = `${id}-cross`;

  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      aria-hidden="true"
      className={cn('shrink-0 overflow-visible fill-current', className)}
    >
      {animated ? (
        <>
          <defs>
            <mask
              id={overlapId}
              maskUnits="userSpaceOnUse"
              x="-40"
              y="-40"
              width="144"
              height="144"
            >
              <LinkRing {...LINK_B} className="link-roll-b fill-white" />
            </mask>
            <mask id={crossId} maskUnits="userSpaceOnUse" x="-40" y="-40" width="144" height="144">
              <rect x="-40" y="-40" width="144" height="144" fill="white" />
              <g mask={`url(#${overlapId})`}>
                <LinkRing {...LINK_A} className="link-roll-a fill-black" />
              </g>
            </mask>
          </defs>
          <g mask={`url(#${crossId})`}>
            <LinkRing {...LINK_A} className="link-roll-a" />
            <LinkRing {...LINK_B} className="link-roll-b" />
          </g>
        </>
      ) : (
        <path fillRule="evenodd" d={LINK_STATIC} />
      )}
    </svg>
  );
}
LinkMark.displayName = 'LinkMark';

export const StepTMark = createMark(function Shape() {
  return (
    <>
      <polygon points={diamond(13, 22, 8)} />
      <polygon points={diamond(32, 22, 8)} />
      <polygon points={diamond(51, 22, 8)} />
      <polygon points="28,28 36,28 36,52 32,59 28,52" />
    </>
  );
}, 'StepTMark');

function band(from: number, to: number) {
  const corners = [
    [34, from],
    [94, from],
    [94, to],
    [34, to],
  ] as const;
  return corners.map(([u, v]) => `${round((u + v) / 2)},${round((u - v) / 2)}`).join(' ');
}

export const BandsMark = createMark(function Shape() {
  return (
    <>
      <polygon points={band(-30, -12)} />
      <polygon points={band(-8, 8)} />
      <polygon points={band(12, 30)} />
    </>
  );
}, 'BandsMark');

export const StackMark = createMark(function Shape() {
  return (
    <>
      {[4, 19, 34].map((y) => (
        <polygon
          key={y}
          points={`32,${y} 60,${y + 20} 60,${y + 28} 32,${y + 8} 4,${y + 28} 4,${y + 20}`}
        />
      ))}
    </>
  );
}, 'StackMark');
