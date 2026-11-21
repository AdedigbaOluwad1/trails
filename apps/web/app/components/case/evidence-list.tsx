import { toolTitle } from '@trails/shared';
import type { CaseTrace, VerifiedEvidence } from '~/api/generated/model';
import { AppIcon } from '~/components/app-icon';
import { cn } from '~/lib/cn';
import { formatFact } from '~/lib/fact-format';
import { inertText } from '~/lib/model-text';

export function evidenceSummary(evidence: readonly VerifiedEvidence[]): string {
  const total = evidence.length;
  const failed = evidence.filter((item) => !item.verified).length;
  const noun = total === 1 ? 'claim' : 'claims';
  if (failed === 0) {
    return total === 1
      ? 'The decision rests on 1 claim, and it matches what the lookup returned.'
      : `The decision rests on ${total} ${noun}, and all of them match what the lookups returned.`;
  }
  return `${failed} of ${total} ${noun} could not be confirmed against what the lookups returned. Check ${failed === 1 ? 'it' : 'them'} before acting.`;
}

function sourceFor(trace: CaseTrace | undefined, stepRef: string) {
  const step = trace?.steps.find((s) => s.step_ref === stepRef);
  const name = step?.title ?? (step?.tool ? toolTitle(step.tool) : null);
  return { step, name };
}

export function EvidenceList({
  evidence,
  trace,
  canSeeRaw,
  onOpenStep,
  fresh,
}: {
  evidence: readonly VerifiedEvidence[];
  trace: CaseTrace | undefined;
  canSeeRaw: boolean;
  onOpenStep: (stepRef: string) => void;
  fresh?: (key: string) => boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-small text-text-2">{evidenceSummary(evidence)}</p>
      <ol className="flex flex-col gap-3">
        {evidence.map((item, index) => {
          const { step, name } = sourceFor(trace, item.step_id);
          const fact = step?.facts?.find((f) => f.path === item.path);
          return (
            <li
              key={`${item.step_id}-${item.path}-${index}`}
              style={{ animationDelay: `${index * 140 + 200}ms` }}
              className={cn(
                'grid grid-cols-[2.25rem_1fr] gap-x-4 rounded-lg border p-4',
                fresh?.(`ev:${item.step_id}:${item.path}`) && 'motion-safe:animate-pop',
                item.verified ? 'border-border' : 'border-danger/40 bg-danger-soft',
              )}
            >
              <span
                className={cn(
                  'flex size-9 items-center justify-center rounded-full',
                  item.verified ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger',
                )}
                aria-hidden="true"
              >
                <AppIcon name={item.verified ? 'common.check' : 'common.warning'} size={20} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1.5">
                  <h3 className="text-body font-medium text-text">{inertText(item.supports)}</h3>
                  <span
                    className={cn(
                      'ml-auto rounded-full px-3 py-1.5 text-caption font-medium',
                      item.verified ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger',
                    )}
                  >
                    {item.verified ? 'Matches the record' : 'Could not confirm'}
                  </span>
                </div>
                <div className="mt-2 flex w-fit max-w-full flex-wrap items-baseline gap-1.5 rounded-md bg-surface-2 px-2.5 py-1.5 text-small">
                  <span className="text-text-2">
                    {fact?.label ?? 'A field the lookup does not describe'}
                  </span>
                  {fact && trace ? (
                    <span className="font-medium break-all text-text">
                      {formatFact(fact, trace.currency)}
                    </span>
                  ) : null}
                </div>
                {item.problem ? (
                  <p className="mt-2 text-small text-danger">{item.problem}</p>
                ) : null}
                <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-text-3">
                  <span className="rounded-full border border-border px-2 py-0.5">
                    Source {item.step_id}
                  </span>
                  <span>{name ?? 'A lookup that is not in the trace'}</span>
                  {step ? (
                    <button
                      type="button"
                      onClick={() => onOpenStep(item.step_id)}
                      className="ml-1 text-accent underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
                    >
                      See it in the trace
                    </button>
                  ) : null}
                </div>
                {canSeeRaw && item.quote ? (
                  <p className="mt-2 font-mono text-code text-text-3">Quoted: {item.quote}</p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
