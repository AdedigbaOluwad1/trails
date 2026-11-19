import type { Currency } from '@trails/shared';
import type { TraceFact } from '~/api/generated/model';
import { cn } from '~/lib/cn';
import { formatFact } from '~/lib/fact-format';

interface FactListProps {
  facts: readonly TraceFact[];
  currency: Currency;
  className?: string;
}

function Rows({ facts, currency }: { facts: readonly TraceFact[]; currency: Currency }) {
  return (
    <dl className="grid grid-cols-[minmax(8rem,14rem)_1fr] gap-x-4 gap-y-1.5 max-md:grid-cols-1">
      {facts.map((fact) => (
        <div key={fact.path} className="contents">
          <dt className="text-text-3">{fact.label}</dt>
          <dd
            className={cn(
              'min-w-0 break-words text-text',
              (fact.masked || fact.kind === 'identifier') && 'font-mono text-code',
              fact.kind === 'money_minor' && 'tabular',
            )}
          >
            {formatFact(fact, currency)}
            {fact.masked ? <span className="ml-2 text-caption text-text-3">masked</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function FactList({ facts, currency, className }: FactListProps) {
  const documented = facts.filter((fact) => fact.documented);
  const other = facts.filter((fact) => !fact.documented);
  if (facts.length === 0) {
    return (
      <p className={cn('text-small text-text-3', className)}>
        This lookup returned none of its documented fields.
      </p>
    );
  }
  return (
    <div className={cn('flex flex-col gap-2 text-small', className)}>
      {documented.length > 0 ? <Rows facts={documented} currency={currency} /> : null}
      {other.length > 0 ? (
        <details className="rounded-md border border-border px-3 py-2">
          <summary className="cursor-pointer text-text-2">
            {`Other fields (${other.length}), not described by the tool`}
          </summary>
          <div className="mt-2">
            <Rows facts={other} currency={currency} />
          </div>
        </details>
      ) : null}
    </div>
  );
}
