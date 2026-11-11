import type { ComponentType } from 'react';
import { LinkMark, type MarkProps } from '~/components/brand-marks';
import { cn } from '~/lib/cn';

export type { MarkProps };

export const BrandMark = LinkMark;

interface BrandTileProps extends MarkProps {
  Mark?: ComponentType<MarkProps>;
}

export function BrandTile({
  size = 32,
  className,
  animated = false,
  Mark = BrandMark,
}: BrandTileProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center bg-accent text-accent-contrast',
        className,
      )}
      style={{ width: size, height: size, borderRadius: size * 0.225 }}
    >
      <Mark size={size * 0.66} animated={animated} />
    </span>
  );
}

interface WordmarkProps {
  size?: number;
  className?: string;
}

export function Wordmark({ size = 24, className }: WordmarkProps) {
  return (
    <span
      style={{ fontSize: size, lineHeight: 0.95 }}
      className={cn(
        'inline-block font-brand font-extrabold text-brand lowercase dark:text-white',
        className,
      )}
    >
      trails
    </span>
  );
}

export function TypedWordmark({ size = 24, className }: WordmarkProps) {
  return (
    <span
      role="img"
      aria-label="trails"
      style={{ fontSize: size, lineHeight: 0.95 }}
      className={cn(
        'inline-flex font-brand font-extrabold text-brand lowercase dark:text-white',
        className,
      )}
    >
      {'trails'.split('').map((letter, index) => (
        <span key={index} aria-hidden="true" className="type-letter">
          {letter}
        </span>
      ))}
    </span>
  );
}

interface LockupProps {
  Mark?: ComponentType<MarkProps>;
  size?: number;
  layout?: 'horizontal' | 'stacked';
  mark?: boolean;
  className?: string;
}

export function Lockup({
  Mark = BrandMark,
  size = 24,
  layout = 'horizontal',
  mark = true,
  className,
}: LockupProps) {
  const stacked = layout === 'stacked';
  const standalone = (
    <Mark size={Math.round(size * (stacked ? 2.8 : 1.5))} className="text-accent" />
  );

  return (
    <span
      style={stacked ? undefined : { gap: Math.round(size * 0.4) }}
      className={cn(
        'inline-flex',
        stacked ? 'flex-col items-center gap-3' : 'items-center',
        className,
      )}
    >
      {mark ? standalone : null}
      <span className={cn('inline-flex flex-col', stacked && 'items-center')}>
        <Wordmark size={size} />
      </span>
    </span>
  );
}
