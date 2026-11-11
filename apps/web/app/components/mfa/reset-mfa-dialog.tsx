import { useState } from 'react';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Dialog } from '~/components/ui/dialog';
import { Field, Input } from '~/components/ui/field';

interface ResetMfaDialogProps {
  open: boolean;
  title: string;
  description: string;
  askEmail?: boolean;
  pending: boolean;
  error: string | null;
  onSubmit: (input: { reason: string; email: string }) => void;
  onClose: () => void;
}

export function ResetMfaDialog({
  open,
  title,
  description,
  askEmail = false,
  pending,
  error,
  onSubmit,
  onClose,
}: ResetMfaDialogProps) {
  const [reason, setReason] = useState('');
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);

  const reasonError = touched && reason.trim().length < 3 ? 'Give a short reason.' : undefined;
  const emailError = touched && askEmail && !email.trim() ? "Enter the admin's email." : undefined;

  const close = () => {
    setReason('');
    setEmail('');
    setTouched(false);
    onClose();
  };

  const submit = () => {
    setTouched(true);
    if (reason.trim().length < 3 || (askEmail && !email.trim())) return;
    onSubmit({ reason: reason.trim(), email: email.trim() });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={title}
      description={description}
      size="sm"
      tone="warning"
      actions={
        <>
          <Button variant="ghost" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            loading={pending}
            loadingLabel="Resetting…"
            onClick={submit}
          >
            Reset second factor
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {error ? <Banner variant="danger">{error}</Banner> : null}
        {askEmail ? (
          <Field label="Admin's email" error={emailError}>
            {({ id }) => (
              <Input
                id={id}
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            )}
          </Field>
        ) : null}
        <Field label="Reason" hint="Kept in the access log." error={reasonError}>
          {({ id }) => (
            <Input id={id} value={reason} onChange={(event) => setReason(event.target.value)} />
          )}
        </Field>
        <button type="submit" aria-hidden="true" className="sr-only" tabIndex={-1} />
      </form>
    </Dialog>
  );
}
