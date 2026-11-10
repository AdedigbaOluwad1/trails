import { cn } from '~/lib/cn';

interface StageProgressProps {
  stages: readonly string[];
  active: number;
  className?: string;
}

export function StageProgress({ stages, active, className }: StageProgressProps) {
  const total = stages.length;
  const current = Math.min(active, total - 1);
  const complete = active >= total;

  return (
    <div className={cn('flex flex-col items-center gap-4', className)}>
      <ol aria-label="Progress" className="m-0 flex list-none items-center gap-3.5 p-0">
        {stages.map((stage, index) => {
          const state = index < active ? 'done' : index === active ? 'now' : 'todo';
          return (
            <li
              key={stage}
              aria-current={state === 'now' ? 'step' : undefined}
              className={cn(
                'size-3 rotate-45 border-2 transition-colors duration-base ease-standard',
                state === 'done' && 'border-signal bg-signal',
                state === 'now' && 'step-beat border-signal',
                state === 'todo' && 'border-border-strong',
              )}
            >
              <span className="sr-only">
                {stage}
                {state === 'done' ? ', done' : state === 'now' ? ', in progress' : ''}
              </span>
            </li>
          );
        })}
      </ol>
      <p role="status" aria-live="polite" className="min-h-6 text-body font-medium text-brand">
        {complete ? 'Done' : stages[current]}
        {complete ? null : (
          <span className="ml-2 font-normal text-text-3">
            {current + 1} of {total}
          </span>
        )}
      </p>
    </div>
  );
}
