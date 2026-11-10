import { useState } from 'react';
import { toast } from 'sonner';
import { useAddCaseNote } from '~/api/generated/cases/cases';
import { ApiError } from '~/api/errors';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Field, Textarea } from '~/components/ui/field';

export function NoteForm({ caseId }: { caseId: string }) {
  const add = useAddCaseNote();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (note.trim() === '') return;
        setError(null);
        add.mutate(
          { id: caseId, data: { note: note.trim() } },
          {
            onSuccess: () => {
              setNote('');
              toast.success('Note added.');
            },
            onError: (caught) =>
              setError(
                caught instanceof ApiError ? caught.message : 'The note could not be added.',
              ),
          },
        );
      }}
    >
      {error ? <Banner variant="danger">{error}</Banner> : null}
      <Field label="Note">
        {({ id, describedBy }) => (
          <Textarea
            id={id}
            aria-describedby={describedBy}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </Field>
      <div>
        <Button
          type="submit"
          variant="secondary"
          loading={add.isPending}
          loadingLabel="Adding…"
          disabled={note.trim() === ''}
        >
          Add note
        </Button>
      </div>
    </form>
  );
}
