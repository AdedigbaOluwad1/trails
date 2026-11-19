import type { ResponseField } from '../gateway/shape';

export interface TimelineSource {
  stepRef: string;
  tool: string;
  ok: boolean;
  output: Record<string, unknown>;
  fields: readonly ResponseField[];
}

export interface TimelineHop {
  order: number;
  label: string;
  reached: boolean;
  step_ref: string | null;
  tool: string | null;
}

function reachedBy(value: unknown, when: unknown): boolean {
  if (when !== undefined) return value === when;
  return value !== null && value !== undefined && value !== false && value !== '' && value !== 0;
}

export function buildTimeline(sources: readonly TimelineSource[]) {
  const hops = new Map<number, TimelineHop>();
  for (const source of sources) {
    for (const field of source.fields) {
      const tag = field.timeline;
      if (!tag) continue;
      const known = hops.get(tag.order);
      const looked = source.ok && field.path in source.output;
      const reached = looked && reachedBy(source.output[field.path], tag.reached_when);
      if (known && (known.reached || !looked)) continue;
      hops.set(tag.order, {
        order: tag.order,
        label: tag.label,
        reached,
        step_ref: looked ? source.stepRef : (known?.step_ref ?? null),
        tool: looked ? source.tool : (known?.tool ?? null),
      });
    }
  }
  const ordered = [...hops.values()].sort((a, b) => a.order - b.order);
  const stop = ordered.findIndex((hop) => !hop.reached);
  return {
    hops: ordered,
    stopped_at: stop === -1 ? null : ordered[stop]!.order,
  };
}
