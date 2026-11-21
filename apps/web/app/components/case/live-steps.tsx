import type { CaseTraceCurrency, CaseTraceStep } from '~/api/generated/model';
import { AppIcon } from '~/components/app-icon';
import { cn } from '~/lib/cn';
import { formatFact } from '~/lib/fact-format';
import { elapsed, iconFor, keyFacts, tone } from './trace-timeline';

export function LiveSteps({
  steps,
  currency,
  fresh,
}: {
  steps: readonly CaseTraceStep[];
  currency: CaseTraceCurrency;
  fresh: (key: string) => boolean;
}) {
  const start = steps[0]?.created_at ?? 0;
  return (
    <ol className="flex flex-col gap-3" aria-live="polite">
      {steps.map((step) => {
        const facts =
          step.kind === 'tool_result' && step.tool_ok !== false ? keyFacts(step.facts, 2) : [];
        return (
          <li
            key={step.ws_seq}
            className={cn(
              'flex items-start gap-3',
              fresh(`step:${step.ws_seq}`) && 'motion-safe:animate-pop',
            )}
          >
            <span
              className={cn(
                'flex size-8 shrink-0 items-center justify-center rounded-full',
                tone(step),
              )}
              aria-hidden="true"
            >
              <AppIcon name={iconFor(step)} size={16} />
            </span>
            <div className="min-w-0 flex-1 pt-1">
              <div className="flex flex-wrap items-center gap-x-3">
                <p className="text-small font-medium text-text">{step.title}</p>
                {step.step_ref ? (
                  <span className="rounded-full border border-border px-2 text-caption text-text-3">
                    Source {step.step_ref}
                  </span>
                ) : null}
                <span className="tabular ml-auto text-caption text-text-3">
                  {elapsed(step.created_at, start)}
                </span>
              </div>
              {facts.length > 0 ? (
                <p className="mt-0.5 text-caption text-text-2">
                  {facts.map((fact) => `${fact.label}: ${formatFact(fact, currency)}`).join(' · ')}
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
      <li className="flex items-center gap-3 text-small text-text-2">
        <span className="flex size-8 shrink-0 items-center justify-center" aria-hidden="true">
          <span className="size-2.5 rounded-full bg-accent motion-safe:animate-pulse-dot" />
        </span>
        Working on the next step…
      </li>
    </ol>
  );
}
