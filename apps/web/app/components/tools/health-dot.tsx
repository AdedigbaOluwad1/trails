import type { ToolHealth } from '~/api/generated/model';
import { cn } from '~/lib/cn';

const STATES = {
  green: { label: 'Healthy', dot: 'bg-success', text: 'text-text' },
  amber: { label: 'Drifted', dot: 'bg-warning', text: 'text-warning' },
  red: { label: 'Failing', dot: 'bg-danger', text: 'text-danger' },
  unknown: { label: 'Not checked', dot: 'bg-text-3', text: 'text-text-2' },
} as const;

export function healthLabel(health: Pick<ToolHealth, 'state' | 'drift'>) {
  return health.drift && health.state === 'green' ? STATES.amber.label : STATES[health.state].label;
}

export function HealthDot({
  health,
  showLabel = true,
}: {
  health: Pick<ToolHealth, 'state' | 'drift'>;
  showLabel?: boolean;
}) {
  const key = health.drift && health.state === 'green' ? 'amber' : health.state;
  const style = STATES[key];
  return (
    <span className={cn('inline-flex items-center gap-2 text-small', style.text)}>
      <span className={cn('size-2.5 shrink-0 rounded-full', style.dot)} aria-hidden />
      {showLabel ? style.label : <span className="sr-only">{style.label}</span>}
    </span>
  );
}
