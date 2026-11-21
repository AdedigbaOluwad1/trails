import type { CaseTraceCurrency, CaseTraceStep, TraceFact } from '~/api/generated/model';
import { AppIcon } from '~/components/app-icon';
import { FactList } from '~/components/case/fact-list';
import { cn } from '~/lib/cn';
import { formatFact } from '~/lib/fact-format';
import type { IconKey } from '~/lib/icons';

const STATUS_LIKE = /status|state|result|found|finali[sz]ed|match|credited|count|amount/i;

export function keyFacts(facts: readonly TraceFact[] | null | undefined, limit = 3): TraceFact[] {
  const usable = (facts ?? []).filter(
    (fact) => fact.documented && fact.value !== null && fact.kind !== 'identifier',
  );
  const first = usable.filter((fact) => STATUS_LIKE.test(`${fact.path} ${fact.label}`));
  return [...first, ...usable.filter((fact) => !first.includes(fact))].slice(0, limit);
}

export function elapsed(at: number, start: number): string {
  const seconds = Math.max(0, Math.round((at - start) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function iconFor(step: CaseTraceStep): IconKey {
  if (step.kind === 'tool_result')
    return step.tool_ok === false ? 'common.warning' : 'common.search';
  if (step.kind === 'model')
    return step.title === 'Proposed a decision' ? 'common.check' : 'common.sparkle';
  if (step.title === 'Handed to a person' || step.title === 'Decision sent back')
    return 'common.warning';
  return 'common.play';
}

export function tone(step: CaseTraceStep) {
  if (
    step.tool_ok === false ||
    step.title === 'Handed to a person' ||
    step.title === 'Decision sent back'
  ) {
    return 'bg-warning-soft text-warning';
  }
  if (step.title === 'Proposed a decision') return 'bg-success-soft text-success';
  if (step.kind === 'tool_result') return 'bg-accent-soft text-accent-text';
  return 'bg-surface-3 text-text-2';
}

export function TraceTimeline({
  steps,
  currency,
  canSeeRaw,
}: {
  steps: readonly CaseTraceStep[];
  currency: CaseTraceCurrency;
  canSeeRaw: boolean;
}) {
  const start = steps[0]?.created_at ?? 0;
  return (
    <ol className="flex flex-col">
      {steps.map((step, index) => {
        const facts =
          step.kind === 'tool_result' && step.tool_ok !== false ? keyFacts(step.facts) : [];
        const last = index === steps.length - 1;
        return (
          <li
            key={step.ws_seq}
            id={step.step_ref ? `trace-${step.step_ref}` : undefined}
            tabIndex={step.step_ref ? -1 : undefined}
            className="grid grid-cols-[2.25rem_1fr] gap-x-4 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <div className="flex flex-col items-center">
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-full',
                  tone(step),
                )}
                aria-hidden="true"
              >
                <AppIcon name={iconFor(step)} size={20} />
              </span>
              {last ? null : <span className="w-px flex-1 bg-border" aria-hidden="true" />}
            </div>
            <div className={cn('min-w-0', last ? 'pb-1' : 'pb-6')}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1.5">
                <h3 className="text-body font-medium text-text">{step.title}</h3>
                {step.step_ref ? (
                  <span className="rounded-full border border-border px-2 py-0.5 text-caption text-text-3">
                    Source {step.step_ref}
                  </span>
                ) : null}
                <span className="tabular ml-auto text-caption text-text-3">
                  {elapsed(step.created_at, start)}
                </span>
              </div>
              {facts.length > 0 ? (
                <dl className="mt-2 flex flex-wrap gap-2">
                  {facts.map((fact) => (
                    <div
                      key={fact.path}
                      className="flex items-baseline gap-1.5 rounded-md bg-surface-2 px-2.5 py-1.5 text-small"
                    >
                      <dt className="text-text-2">{fact.label}</dt>
                      <dd className="font-medium text-text">{formatFact(fact, currency)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p
                  className={cn(
                    'mt-1 text-small',
                    step.tool_ok === false ? 'text-warning' : 'text-text-2',
                  )}
                >
                  {step.sentence}
                </p>
              )}
              {step.kind === 'tool_result' &&
              step.tool_ok !== false &&
              (step.facts ?? []).length > 0 ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-caption text-text-3">
                    Show everything it found
                  </summary>
                  <FactList facts={step.facts ?? []} currency={currency} className="mt-2" />
                </details>
              ) : null}
              {canSeeRaw && (step.input !== null || step.output !== null) ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-caption text-text-3">
                    Technical details
                  </summary>
                  <div className="mt-2 grid grid-cols-2 gap-3 max-md:grid-cols-1">
                    {(
                      [
                        ['Input', step.input],
                        ['Output', step.output],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label}>
                        <h4 className="mb-1 text-caption text-text-3">{label}</h4>
                        <pre className="max-h-48 overflow-auto rounded-md bg-surface-2 p-2 font-mono text-code">
                          {value === null ? 'None' : JSON.stringify(value, null, 2)}
                        </pre>
                      </div>
                    ))}
                  </div>
                </details>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
