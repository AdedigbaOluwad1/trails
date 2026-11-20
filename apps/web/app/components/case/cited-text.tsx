import { Fragment } from 'react';
import { Link } from 'react-router';

const REF = /\((S\d{1,3})\)|\b(S\d{1,3})\b/g;

export function splitCitations(text: string): { text: string; ref: string | null }[] {
  const parts: { text: string; ref: string | null }[] = [];
  let last = 0;
  for (const match of text.matchAll(REF)) {
    const at = match.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at), ref: null });
    const ref = match[1] ?? match[2] ?? match[0];
    parts.push({ text: ref, ref });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), ref: null });
  return parts;
}

const PILL =
  'inline-flex items-baseline rounded-full bg-accent-soft px-1.5 text-caption font-medium text-accent-text hover:underline focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none';

export function CitedText({
  text,
  onOpenStep,
  stepHref,
}: {
  text: string;
  onOpenStep?: (ref: string) => void;
  stepHref?: (ref: string) => string;
}) {
  return (
    <>
      {splitCitations(text).map((part, index) => {
        if (!part.ref) return <Fragment key={index}>{part.text}</Fragment>;
        const label = `Source ${part.ref}: open this step in the trace`;
        if (onOpenStep) {
          return (
            <button
              key={index}
              type="button"
              className={PILL}
              aria-label={label}
              title="Open this step in the trace"
              onClick={() => onOpenStep(part.ref!)}
            >
              {part.ref}
            </button>
          );
        }
        if (stepHref) {
          return (
            <Link
              key={index}
              to={stepHref(part.ref)}
              className={PILL}
              aria-label={label}
              title="Open this step in the trace"
            >
              {part.ref}
            </Link>
          );
        }
        return <Fragment key={index}>{part.text}</Fragment>;
      })}
    </>
  );
}
