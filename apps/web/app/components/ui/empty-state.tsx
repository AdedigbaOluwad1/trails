import type { ReactNode } from 'react';
import { AppIcon } from '~/components/app-icon';
import type { IconKey } from '~/lib/icons';
import { cn } from '~/lib/cn';

interface EmptyStateProps {
  icon: IconKey;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}>
      <AppIcon name={icon} size={48} className="text-text-3" />
      <div className="flex flex-col gap-1">
        <h3 className="text-h3">{title}</h3>
        <p className="max-w-sm text-small text-text-2">{description}</p>
      </div>
      {action}
    </div>
  );
}
