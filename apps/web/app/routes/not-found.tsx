import { Link } from 'react-router';
import { buttonStyles } from '~/components/ui/button';
import { EmptyState } from '~/components/ui/empty-state';
import { paths } from '~/lib/paths';

export function meta() {
  return [{ title: 'Page not found · trails' }];
}

export default function NotFound() {
  return (
    <EmptyState
      icon="common.search"
      title="Page not found"
      description="That page doesn't exist. Head back to the overview."
      action={
        <Link to={paths.dashboard} className={buttonStyles({ variant: 'primary' })}>
          Go to overview
        </Link>
      }
    />
  );
}
