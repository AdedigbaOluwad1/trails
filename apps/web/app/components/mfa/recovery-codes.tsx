import { useState } from 'react';
import { AppIcon } from '~/components/app-icon';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';

interface RecoveryCodesProps {
  codes: readonly string[];
  doneLabel: string;
  onDone: () => void;
}

export function RecoveryCodes({ codes, doneLabel, onDone }: RecoveryCodesProps) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  const text = codes.join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([`${text}\n`], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'trails-recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-4">
      <Banner variant="warning">
        Each code works once, in place of an authenticator code. They are shown only now. Keep them
        somewhere safe and private.
      </Banner>
      <ul
        aria-label="Recovery codes"
        className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-md border border-border bg-surface p-4 font-mono text-code text-text"
      >
        {codes.map((code) => (
          <li key={code} className="tabular select-all">
            {code}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => void copy()}>
          <AppIcon name={copied ? 'common.check' : 'common.copy'} size={16} />
          {copied ? 'Copied' : 'Copy all'}
        </Button>
        <Button variant="secondary" size="sm" onClick={download}>
          <AppIcon name="common.download" size={16} />
          Download
        </Button>
      </div>
      <label className="flex items-start gap-2 text-small text-text">
        <Checkbox checked={saved} onChange={(event) => setSaved(event.target.checked)} />I saved
        these codes
      </label>
      <Button variant="primary" disabled={!saved} onClick={onDone} className="h-11">
        {doneLabel}
      </Button>
    </div>
  );
}
