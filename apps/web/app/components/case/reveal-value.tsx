import { useEffect, useState } from 'react';
import { useRevealCaseValue } from '~/api/generated/cases/cases';
import { ApiError } from '~/api/errors';
import { Button } from '~/components/ui/button';
import { ReasonDialog } from '~/components/ui/reason-dialog';

const SHOW_MS = 15_000;

interface RevealValueProps {
  caseId: string;
  field: string;
  masked: string;
  label: string;
}

export function RevealValue({ caseId, field, masked, label }: RevealValueProps) {
  const reveal = useRevealCaseValue();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [value, setValue] = useState<string | null>(null);

  useEffect(() => {
    if (value === null) return;
    const timer = window.setTimeout(() => setValue(null), SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [value]);

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="font-mono text-code">{value ?? masked}</span>
      {value === null ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Reveal ${label}`}
          onClick={() => setOpen(true)}
        >
          Reveal
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Hide ${label}`}
          onClick={() => setValue(null)}
        >
          Hide
        </Button>
      )}
      <ReasonDialog
        open={open}
        title={`Reveal ${label}`}
        description="The value is shown for 15 seconds, then hidden again. Your reason and the reveal are written to the record."
        confirmLabel="Reveal"
        tone="warning"
        pending={reveal.isPending}
        error={error}
        onCancel={() => {
          setOpen(false);
          setError(null);
        }}
        onConfirm={(reason) =>
          reveal.mutate(
            { id: caseId, data: { field, reason } },
            {
              onSuccess: (result) => {
                setValue(result.value);
                setOpen(false);
                setError(null);
              },
              onError: (c) =>
                setError(c instanceof ApiError ? c.message : 'The value could not be revealed.'),
            },
          )
        }
      />
    </span>
  );
}
