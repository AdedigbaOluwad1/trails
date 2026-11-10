import type { ActionState } from '~/api/generated/model';
import { cn } from '~/lib/cn';

export const ACTION_STATE_LABELS: Record<ActionState, string> = {
  proposed: 'Proposed',
  awaiting_approval: 'Waiting for approval',
  approved: 'Approved',
  rejected: 'Rejected',
  shadow: 'Shadow',
  sent: 'Sent',
  confirmed: 'Confirmed by the bank',
  failed: 'Failed',
  retrying: 'Retrying',
  failed_final: 'Failed for good',
};

const STYLES: Record<ActionState, string> = {
  proposed: 'bg-surface-3 text-text-2',
  awaiting_approval: 'bg-warning-soft text-warning',
  approved: 'bg-info-soft text-info',
  rejected: 'border border-border-strong bg-surface-3 text-text',
  shadow: 'border border-dashed border-border-strong bg-surface text-text-2',
  sent: 'bg-info-soft text-info',
  confirmed: 'bg-success-soft text-success',
  failed: 'bg-danger-soft text-danger',
  retrying: 'bg-warning-soft text-warning',
  failed_final: 'bg-danger-soft text-danger',
};

export function ActionStatePill({ state, className }: { state: ActionState; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center rounded-full px-2.5 text-caption whitespace-nowrap',
        STYLES[state],
        className,
      )}
    >
      {ACTION_STATE_LABELS[state]}
    </span>
  );
}

export function ShadowBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center rounded-full border border-dashed border-border-strong px-2.5 text-caption whitespace-nowrap text-text',
        className,
      )}
      title="A shadow action is recorded but never sent."
    >
      Shadow: not sent
    </span>
  );
}
