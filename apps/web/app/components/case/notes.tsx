import { useState } from 'react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { getGetCaseQueryKey, useAddCaseNote } from '~/api/generated/cases/cases';
import type { CaseNote } from '~/api/generated/model';
import { RelativeTime } from '~/components/ui/relative-time';
import { ApiError } from '~/api/errors';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Field, Textarea } from '~/components/ui/field';

export function NoteForm({ caseId }: { caseId: string }) {
  const client = useQueryClient();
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
              void client.invalidateQueries({ queryKey: getGetCaseQueryKey(caseId) });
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

export function NotesList({ notes }: { notes: readonly CaseNote[] }) {
  if (notes.length === 0) {
    return <p className="text-small text-text-2">No notes yet.</p>;
  }
  return (
    <ul className="flex flex-col divide-y divide-border">
      {notes.map((item) => (
        <li key={item.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-baseline gap-x-3 text-small">
            <span className="font-medium">{item.author}</span>
            <RelativeTime at={item.created_at} className="text-text-3" />
          </div>
          <p className="text-small whitespace-pre-wrap text-text-2">{item.note}</p>
        </li>
      ))}
    </ul>
  );
}
