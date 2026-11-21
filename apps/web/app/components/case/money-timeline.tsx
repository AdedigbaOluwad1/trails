import { toolTitle } from '@trails/shared';
import type { MoneyTimeline as MoneyTimelineData } from '~/api/generated/model';
import { AppIcon } from '~/components/app-icon';
import { cn } from '~/lib/cn';

interface MoneyTimelineProps {
  timeline: MoneyTimelineData;
  onOpenStep?: (stepRef: string) => void;
  fresh?: (key: string) => boolean;
}

export function hopKey(hop: MoneyTimelineData['hops'][number], stoppedAt: number | null) {
  return `hop:${hop.order}:${hop.order === stoppedAt ? 'stop' : hop.reached ? 'done' : 'open'}`;
}

export function MoneyTimeline({ timeline, onOpenStep, fresh }: MoneyTimelineProps) {
  if (timeline.hops.length === 0) return null;
  const stopped = timeline.hops.find((hop) => hop.order === timeline.stopped_at);
  return (
    <section aria-label="Where the money went" className="flex flex-col gap-3">
      <p className="text-small text-text-2">
        {stopped ? (
          <>
            The money stopped before{' '}
            <span className="font-medium text-text">
              {stopped.label.charAt(0).toLowerCase() + stopped.label.slice(1)}
            </span>
            .
          </>
        ) : (
          'Every step the tools can see was completed.'
        )}
      </p>
      <ol className="flex flex-wrap items-stretch gap-2">
        {timeline.hops.map((hop, index) => {
          const isStop = hop.order === timeline.stopped_at;
          const after = timeline.stopped_at !== null && hop.order > timeline.stopped_at;
          return (
            <li key={hop.order} className="flex items-center gap-2">
              {index > 0 ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    'h-px w-6 max-md:hidden',
                    hop.reached ? 'bg-success' : 'bg-border-strong',
                  )}
                />
              ) : null}
              <div
                className={cn(
                  'flex min-w-36 flex-col gap-1 rounded-md border px-3 py-2 text-small',
                  fresh?.(hopKey(hop, timeline.stopped_at)) && 'motion-safe:animate-pop',
                  isStop
                    ? 'border-danger/40 bg-danger-soft'
                    : hop.reached
                      ? 'border-border'
                      : 'border-dashed border-border text-text-3',
                )}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <AppIcon
                    name={hop.reached ? 'common.check' : isStop ? 'common.warning' : 'common.clock'}
                    size={16}
                    className={cn(
                      hop.reached ? 'text-success' : isStop ? 'text-danger' : 'text-text-3',
                    )}
                  />
                  {hop.label}
                </span>
                <span className="text-caption text-text-3">
                  {isStop
                    ? 'Stopped here'
                    : hop.reached
                      ? 'Done'
                      : after
                        ? 'Not reached'
                        : 'Not verified'}
                </span>
                {hop.step_ref && hop.tool ? (
                  onOpenStep ? (
                    <button
                      type="button"
                      onClick={() => onOpenStep(hop.step_ref!)}
                      className="w-fit text-caption text-accent underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
                    >
                      {toolTitle(hop.tool)} ({hop.step_ref})
                    </button>
                  ) : (
                    <span className="text-caption text-text-3">
                      {toolTitle(hop.tool)} ({hop.step_ref})
                    </span>
                  )
                ) : (
                  <span className="text-caption text-text-3">No lookup confirmed this</span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
