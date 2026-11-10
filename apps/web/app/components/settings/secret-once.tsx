import { useState } from 'react';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Dialog } from '~/components/ui/dialog';

interface SecretOnceProps {
  title: string;
  secret: string | null;
  onClose: () => void;
}

export function SecretOnce({ title, secret, onClose }: SecretOnceProps) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog
      open={secret !== null}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
      title={title}
      description="Copy it now. It is shown once and cannot be read again."
      tone="warning"
      actions={
        <Button
          variant="primary"
          onClick={() => {
            setCopied(false);
            onClose();
          }}
        >
          I have copied it
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <code className="block rounded-md border border-border bg-surface-2 p-3 font-mono text-code break-all select-all">
          {secret}
        </code>
        <div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              if (secret) void navigator.clipboard.writeText(secret).then(() => setCopied(true));
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        {copied ? <Banner variant="success">Copied to the clipboard.</Banner> : null}
      </div>
    </Dialog>
  );
}
