import { BrandMark, TypedWordmark } from '~/components/brand-mark';
import { Spinner } from '~/components/ui/spinner';
import { StageProgress } from '~/components/ui/stage-progress';
import { cn } from '~/lib/cn';

interface AppLoadingProps {
  fullscreen?: boolean;
  stages?: readonly string[];
  active?: number;
  message?: string;
  indicator?: 'dots' | 'spinner';
  className?: string;
}

export function AppLoading({
  fullscreen = true,
  stages,
  active = 0,
  message = 'Getting things ready',
  indicator = 'dots',
  className,
}: AppLoadingProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex flex-col items-center justify-center gap-8 bg-bg px-6 text-text',
        fullscreen ? 'min-h-dvh' : 'h-96 rounded-lg',
        className,
      )}
    >
      <div
        className="flex animate-rise flex-col items-center gap-8"
        style={{ animationDelay: '150ms' }}
      >
        <BrandMark size={120} animated className="text-accent" />
        <TypedWordmark size={72} />
        {stages ? (
          <StageProgress stages={stages} active={active} />
        ) : indicator === 'spinner' ? (
          <span className="inline-flex items-center gap-2 text-small text-text-3">
            <Spinner className="text-accent" />
            {message}
          </span>
        ) : (
          <span className="relative text-small text-text-3">
            {message}
            <span aria-hidden="true" className="absolute left-full whitespace-nowrap">
              {[0, 1, 2].map((dot) => (
                <span key={dot} className="loading-dot">
                  .
                </span>
              ))}
            </span>
          </span>
        )}
      </div>
    </div>
  );
}
