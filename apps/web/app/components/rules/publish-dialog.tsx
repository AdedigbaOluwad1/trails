import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { CaseTypeDefinition, SimulationResult } from '~/api/generated/model';
import { useSimulateCaseTypeRules } from '~/api/generated/case-types/case-types';
import { ApiError } from '~/api/errors';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Dialog } from '~/components/ui/dialog';
import { Field, Input } from '~/components/ui/field';
import { Spinner } from '~/components/ui/spinner';

interface PublishDialogProps {
  open: boolean;
  caseTypeId: string;
  definition: CaseTypeDefinition;
  rulesChanged: boolean;
  publishing: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (note: string) => void;
}

export function PublishDialog({
  open,
  caseTypeId,
  definition,
  rulesChanged,
  publishing,
  error,
  onCancel,
  onConfirm,
}: PublishDialogProps) {
  const simulate = useSimulateCaseTypeRules();
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const { mutate } = simulate;

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setFailure(null);
    setNote('');
    if (!rulesChanged) return;
    mutate(
      {
        id: caseTypeId,
        data: {
          draft: {
            rules: definition.rules ?? [],
            default: definition.default ?? {
              disposition: 'needs_review',
              reason: 'no_rule_matched',
            },
          },
        },
      },
      {
        onSuccess: setResult,
        onError: (caught) =>
          setFailure(caught instanceof ApiError ? caught.message : 'The simulation could not run.'),
      },
    );
  }, [open, rulesChanged, caseTypeId, definition, mutate]);

  const waiting = rulesChanged && result === null && failure === null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      title="Publish a new version"
      description="Past decisions keep the version they used. New cases use this one."
      size="lg"
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={publishing}
            loadingLabel="Publishing…"
            disabled={waiting}
            onClick={() => onConfirm(note)}
          >
            Publish
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" aria-live="polite">
        {error ? <Banner variant="danger">{error}</Banner> : null}
        {!rulesChanged ? (
          <Banner variant="info">
            The rules are unchanged, so no past case would be decided differently.
          </Banner>
        ) : waiting ? (
          <p className="flex items-center gap-2 text-small text-text-2">
            <Spinner /> Replaying recent cases against the new rules…
          </p>
        ) : failure ? (
          <Banner variant="warning" title="The preview failed">
            {failure} You can still publish, but nothing has been checked.
          </Banner>
        ) : result ? (
          <>
            {result.compared === 0 ? (
              <Banner variant="info" title="There is nothing to compare yet">
                {explainEmpty(result)} You can still publish. The new rules apply to cases from now
                on.
              </Banner>
            ) : (
              <Banner
                variant={result.flipped === 0 ? 'success' : 'warning'}
                title={
                  result.flipped === 0
                    ? 'No recent case would change'
                    : `${result.flipped} of ${result.compared} recent cases would be decided differently`
                }
              >
                {result.flipped === 0
                  ? ''
                  : `${result.to_auto_resolve} would move to auto-resolve, ${result.to_needs_review} would move to needs review. `}
                {coverage(result)}
              </Banner>
            )}
            {result.flipped > 0 ? (
              <table className="w-full text-left text-small">
                <caption className="sr-only">Cases that would flip</caption>
                <thead className="text-caption text-text-3">
                  <tr>
                    <th scope="col" className="py-2 font-medium">
                      Case
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      Now
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      After
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows
                    .filter((row) => row.flipped)
                    .map((row) => (
                      <tr key={row.case_id} className="border-t border-border">
                        <td className="py-2">
                          <Link
                            to={`/dashboard/cases/${row.case_id}`}
                            className="font-mono hover:underline"
                          >
                            {row.case_id}
                          </Link>
                        </td>
                        <td className="py-2 text-text-2">
                          {row.before.disposition.replace('_', ' ')}
                        </td>
                        <td className="py-2 font-medium">
                          {row.after.disposition.replace('_', ' ')}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            ) : null}
          </>
        ) : null}
        <Field label="Note" hint="Optional. Saved with the version.">
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              value={note}
              maxLength={300}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

export function explainEmpty(result: SimulationResult) {
  if (result.considered === 0) {
    return 'No case of this type has finished an investigation yet, so there is no past decision to replay.';
  }
  const found =
    result.considered === 1
      ? '1 finished investigation was'
      : `${result.considered} finished investigations were`;
  const missed = result.skipped === result.considered ? 'all of them' : `${result.skipped} of them`;
  return `${found} found, but ${missed} could not be replayed because the case record is missing.`;
}

export function coverage(result: SimulationResult) {
  const parts = [`Replayed ${plural(result.compared, 'investigated case', 'investigated cases')}`];
  if (result.skipped > 0) {
    parts.push(`${plural(result.skipped, 'other case', 'other cases')} could not be replayed`);
  }
  const text = `${parts.join('. ')}.`;
  return result.considered >= result.limit
    ? `${text} Only the most recent ${result.limit} are checked.`
    : text;
}
