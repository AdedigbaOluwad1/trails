import { ROLE_LABELS, type AnyRole } from '~/lib/labels';
import { cn } from '~/lib/cn';

const STYLES: Record<AnyRole, string> = {
  admin: 'bg-accent-soft text-accent-text',
  analyst: 'bg-info-soft text-info',
  viewer: 'bg-surface-3 text-text-2',
  support: 'bg-surface-3 text-text-2',
  platform_operator: 'bg-warning-soft text-warning',
};

export function RolePill({ role, className }: { role: AnyRole; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center rounded-full px-2.5 text-caption whitespace-nowrap',
        STYLES[role],
        className,
      )}
    >
      {ROLE_LABELS[role]}
    </span>
  );
}
