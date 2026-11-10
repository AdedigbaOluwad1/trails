import { Link } from 'react-router';
import { AppIcon } from '~/components/app-icon';
import { BrandMark } from '~/components/brand-mark';
import { TrailLogo } from '~/components/brand-logo';
import { Button } from '~/components/ui/button';
import { Tooltip } from '~/components/ui/tooltip';
import type { IconKey } from '~/lib/icons';
import { cn } from '~/lib/cn';

export interface SidebarItem {
  id: string;
  label: string;
  icon: IconKey;
  to?: string;
  onSelect?: () => void;
  count?: number;
}

interface SidebarProps {
  items: readonly SidebarItem[];
  footerItems?: readonly SidebarItem[];
  activeId: string;
  collapsed: boolean;
  onToggle: () => void;
  toggleDisabled?: boolean;
  className?: string;
}

function Item({
  item,
  active,
  collapsed,
}: {
  item: SidebarItem;
  active: boolean;
  collapsed: boolean;
}) {
  const className = cn(
    'flex h-9 w-full items-center gap-3 rounded-md px-3 text-left text-small font-medium transition-colors duration-fast ease-standard',
    active ? 'bg-accent-soft text-accent-text' : 'text-text-2 hover:bg-surface-2 hover:text-text',
    collapsed && 'justify-center px-0',
  );
  const content = (
    <>
      <AppIcon name={item.icon} size={20} />
      {collapsed ? (
        <span className="sr-only">{item.label}</span>
      ) : (
        <span className="flex-1">{item.label}</span>
      )}
      {!collapsed && item.count !== undefined && item.count > 0 ? (
        <span className="tabular rounded-full bg-warning-soft px-1.5 text-caption text-warning">
          {item.count}
        </span>
      ) : null}
    </>
  );
  const control = item.to ? (
    <Link to={item.to} aria-current={active ? 'page' : undefined} className={className}>
      {content}
    </Link>
  ) : (
    <button type="button" onClick={item.onSelect} className={className}>
      {content}
    </button>
  );
  return collapsed ? (
    <Tooltip content={item.label} side="right">
      {control}
    </Tooltip>
  ) : (
    control
  );
}

export function Sidebar({
  items,
  footerItems = [],
  activeId,
  collapsed,
  onToggle,
  toggleDisabled = false,
  className,
}: SidebarProps) {
  return (
    <aside
      className={cn(
        'flex shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-base ease-standard',
        collapsed ? 'w-18' : 'w-62',
        className,
      )}
    >
      <div className={cn('flex h-20 items-center px-5', collapsed && 'justify-center px-0')}>
        {collapsed ? (
          <BrandMark size={32} className="text-accent" />
        ) : (
          <TrailLogo className="h-10" />
        )}
      </div>
      <nav aria-label="Primary" className="flex flex-1 flex-col gap-1 px-3 py-2">
        {items.map((item) => (
          <Item key={item.id} item={item} active={item.id === activeId} collapsed={collapsed} />
        ))}
      </nav>
      <div className="flex flex-col gap-1 border-t border-border px-3 py-3">
        {footerItems.map((item) => (
          <Item key={item.id} item={item} active={item.id === activeId} collapsed={collapsed} />
        ))}
        <Button
          variant="ghost"
          onClick={onToggle}
          disabled={toggleDisabled}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
          className={cn('justify-start gap-3 px-3', collapsed && 'justify-center px-0')}
        >
          <AppIcon name="nav.collapse" size={20} />
          {collapsed ? null : 'Collapse'}
        </Button>
      </div>
    </aside>
  );
}
