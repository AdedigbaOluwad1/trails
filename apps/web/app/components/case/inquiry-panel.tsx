import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError } from '~/api/errors';
import { useAnswerInquiry } from '~/api/generated/approvals/approvals';
import { getGetCaseQueryKey } from '~/api/generated/cases/cases';
import type { Action } from '~/api/generated/model';
import { Button } from '~/components/ui/button';
import { Field, Input } from '~/components/ui/field';
import { Select } from '~/components/ui/select';
import { cn } from '~/lib/cn';
import { humanize } from '~/lib/fact-format';
import { formatAbsolute } from '~/lib/format';

interface InquiryPanelProps {
  action: Action;
  caseId: string;
  canAnswer: boolean;
  now?: number;
}

export function InquiryPanel({ action, caseId, canAnswer, now = Date.now() }: InquiryPanelProps) {
  const client = useQueryClient();
  const answer = useAnswerInquiry();
  const inquiry = action.inquiry;
  const [choice, setChoice] = useState(inquiry?.answers[0] ?? '');
  const [note, setNote] = useState('');
  if (!inquiry) return null;
  const followUpBy =
    typeof action.payload.follow_up_by === 'number' ? action.payload.follow_up_by : null;
  const overdue = action.state === 'sent' && followUpBy !== null && followUpBy < now;
  const fields = Object.entries(action.payload).filter(([key]) => key !== 'follow_up_by');
  const recorded = action.events
    .find((event) => event.state === 'confirmed')
    ?.reason?.match(/^answer:([a-z0-9_]+)\s?(.*)$/);

  return (
    <div className="flex w-full flex-col gap-3 rounded-md border border-border p-3">
      <p className="text-text">
        Ask <span className="font-medium">{inquiry.party}</span>: {inquiry.question}
      </p>
      <dl className="grid grid-cols-[minmax(8rem,12rem)_1fr] gap-x-4 gap-y-1 max-md:grid-cols-1">
        {fields.map(([key, value]) => (
          <div key={key} className="contents">
            <dt className="text-text-3">{humanize(key)}</dt>
            <dd className="font-mono text-code">{String(value)}</dd>
          </div>
        ))}
      </dl>
      {followUpBy !== null && action.state === 'sent' ? (
        <p className={cn(overdue ? 'text-danger' : 'text-text-2')}>
          {overdue ? 'Overdue. Follow up since ' : 'Follow up by '}
          {formatAbsolute(followUpBy)}
        </p>
      ) : null}
      {recorded ? (
        <p className="text-text">
          Answer recorded: <span className="font-medium">{humanize(recorded[1] ?? '')}</span>
          {recorded[2] ? <span className="text-text-2">. {recorded[2]}</span> : null}
        </p>
      ) : null}
      {canAnswer && action.state === 'sent' ? (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            answer.mutate(
              {
                id: action.id,
                data: { answer: choice, ...(note.trim() ? { note: note.trim() } : {}) },
              },
              {
                onSuccess: async () => {
                  toast.success('Answer recorded. The investigation continues.');
                  await client.invalidateQueries({ queryKey: getGetCaseQueryKey(caseId) });
                },
                onError: (error) =>
                  toast.error(
                    error instanceof ApiError ? error.message : 'The answer was not saved.',
                  ),
              },
            );
          }}
        >
          <Field label="Their answer">
            {({ id }) => (
              <Select id={id} value={choice} onChange={(e) => setChoice(e.target.value)}>
                {inquiry.answers.map((option) => (
                  <option key={option} value={option}>
                    {humanize(option)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="min-w-56 flex-1">
            <Field label="Note (optional)">
              {({ id }) => (
                <Input
                  id={id}
                  value={note}
                  maxLength={500}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Who you spoke to, and when"
                />
              )}
            </Field>
          </div>
          <Button type="submit" size="sm" loading={answer.isPending} loadingLabel="Saving…">
            Record answer
          </Button>
        </form>
      ) : null}
    </div>
  );
}
