import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { CopyableId } from '~/components/ui/copyable-id';
import { Dialog } from '~/components/ui/dialog';

export interface IssuedPassword {
  title: string;
  name: string;
  email: string;
  password: string;
}

export function OneTimePasswordDialog({
  issued,
  onClose,
}: {
  issued: IssuedPassword | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={issued !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={issued?.title ?? ''}
      description={issued ? `Give ${issued.name} these details to sign in.` : undefined}
      actions={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      {issued ? (
        <div className="flex flex-col gap-4">
          <Banner variant="warning">
            This password is shown once. Copy it now. It can't be shown again.
          </Banner>
          <dl className="flex flex-col gap-3 text-small">
            <div className="flex flex-col gap-1">
              <dt className="text-caption text-text-3">Email</dt>
              <dd>
                <CopyableId id={issued.email} plain />
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-caption text-text-3">One-time password</dt>
              <dd>
                <CopyableId id={issued.password} plain className="text-body text-text" />
              </dd>
            </div>
          </dl>
        </div>
      ) : null}
    </Dialog>
  );
}
