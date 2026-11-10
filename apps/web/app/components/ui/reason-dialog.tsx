import { useState, type ReactNode } from 'react';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Dialog } from '~/components/ui/dialog';
import { Field, Textarea } from '~/components/ui/field';

interface ReasonDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  pending: boolean;
  error: string | null;
  extra?: ReactNode;
  extraValid?: boolean;
  tone?: 'default' | 'warning' | 'danger';
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}

export function ReasonDialog({
  open,
  title,
  description,
  confirmLabel,
  pending,
  error,
  extra,
  extraValid = true,
  tone = 'default',
  onCancel,
  onConfirm,
}: ReasonDialogProps) {
  const [reason, setReason] = useState('');
  const trimmed = reason.trim();
  const tooShort = trimmed.length > 0 && trimmed.length < 10;

  const close = () => {
    setReason('');
    onCancel();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={title}
      description={description}
      tone={tone}
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant={tone === 'danger' ? 'destructive' : 'primary'}
            loading={pending}
            loadingLabel="Saving…"
            disabled={trimmed.length < 10 || !extraValid}
            onClick={() => onConfirm(trimmed)}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (trimmed.length >= 10 && extraValid) onConfirm(trimmed);
        }}
      >
        {error ? <Banner variant="danger">{error}</Banner> : null}
        {extra}
        <Field
          label="Reason"
          hint="At least 10 characters. It is written to the record."
          error={tooShort ? 'Say a little more.' : undefined}
        >
          {({ id, describedBy, invalid }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              autoFocus
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
      </form>
    </Dialog>
  );
}
