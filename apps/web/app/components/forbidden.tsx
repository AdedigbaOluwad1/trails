import { Link } from 'react-router';
import type { Permission } from '~/api/generated/model';
import { buttonStyles } from '~/components/ui/button';
import { EmptyState } from '~/components/ui/empty-state';
import { homeFor } from '~/lib/nav';

export function Forbidden({ granted }: { granted: readonly Permission[] }) {
  return (
    <div role="alert" className="rounded-lg border border-border bg-surface shadow-card">
      <EmptyState
        icon="common.shield_alert"
        title="Your role can't open this page"
        description="This page is not part of your role. If you need it, ask a workspace admin."
        action={
          <Link to={homeFor('workspace', granted)} className={buttonStyles({ variant: 'primary' })}>
            Go to a page you can use
          </Link>
        }
      />
    </div>
  );
}
