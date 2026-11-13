import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { AppIcon } from '~/components/app-icon';
import { cn } from '~/lib/cn';
import { buttonStyles } from './button';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  back?: { to: string; label: string };
  className?: string;
}

export function PageHeader({ title, subtitle, actions, back, className }: PageHeaderProps) {
  return (
    <header className={cn('mb-6 flex items-start justify-between gap-4', className)}>
      <div className="flex min-w-0 items-start gap-2">
        {back ? (
          <Link
            to={back.to}
            aria-label={back.label}
            title={back.label}
            className={cn(buttonStyles({ variant: 'ghost', size: 'icon-sm' }), '-ml-1.5')}
          >
            <AppIcon name="common.back" size={20} />
          </Link>
        ) : null}
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-h1 wrap-anywhere">{title}</h1>
          {subtitle ? <p className="text-body text-text-2">{subtitle}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
