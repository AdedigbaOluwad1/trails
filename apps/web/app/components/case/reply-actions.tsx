import { useEffect, useState } from 'react';
import { AppIcon } from '~/components/app-icon';
import { Button } from '~/components/ui/button';

export function ReplyActions({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <div className="flex flex-wrap items-center gap-3 pt-1">
      <Button
        size="sm"
        variant="primary"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
        }}
      >
        <AppIcon name={copied ? 'common.check' : 'common.copy'} size={16} />
        {copied ? 'Copied' : 'Copy reply'}
      </Button>
      <span className="relative inline-flex">
        <Button size="sm" variant="secondary" disabled aria-describedby="send-coming-soon">
          <AppIcon name="common.send" size={16} />
          Send to customer
        </Button>
        <span
          id="send-coming-soon"
          className="pointer-events-none absolute -top-3 -right-3 rounded-full bg-accent-soft px-2.5 py-1 text-caption font-medium whitespace-nowrap text-accent-text"
        >
          Coming soon
        </span>
      </span>
    </div>
  );
}
