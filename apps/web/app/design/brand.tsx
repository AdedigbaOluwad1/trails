import { useEffect, useState } from 'react';
import { AppLoading } from '~/components/app-loading';
import { TrailLogo } from '~/components/brand-logo';
import { BrandMark, BrandTile, AccessWordmark, Lockup, Wordmark } from '~/components/brand-mark';
import { Button } from '~/components/ui/button';
import { StageProgress } from '~/components/ui/stage-progress';
import { cn } from '~/lib/cn';
import { DesignSection, Specimen } from './specimen';

const STAGES = [
  'Pulling the transaction record',
  'Matching ledger entries',
  'Checking the settlement trail',
  'Drafting the resolution',
] as const;

const SIGNAL_TOKENS = [
  { token: 'signal', cls: 'bg-signal' },
  { token: 'signal-soft', cls: 'bg-signal-soft' },
  { token: 'signal-text', cls: 'bg-signal-text' },
] as const;

export function Brand() {
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (active >= STAGES.length) return;
    const timer = window.setTimeout(() => setActive((value) => value + 1), 1600);
    return () => window.clearTimeout(timer);
  }, [active]);

  return (
    <DesignSection
      id="brand"
      title="Brand"
      description="trails is a sub-brand of Access. Blue carries action and identity. Orange is the signal: light moving along the trail."
    >
      <Specimen title="Wordmark and lockup" description="Lowercase, weight 800, tight tracking.">
        <div className="flex flex-wrap items-center gap-10">
          <Wordmark size={56} />
          <TrailLogo className="h-16" />
          <Lockup size={32} />
          <Lockup size={32} byline={<AccessWordmark />} />
        </div>
      </Specimen>

      <Specimen
        title="Mark and tile"
        description="The placeholder mark is neutral geometry. Swap in the official Access mark from the brand pack."
      >
        <BrandMark size={72} className="text-brand" />
        <BrandTile size={72} />
        <BrandTile size={40} />
        <BrandMark size={72} animated />
      </Specimen>

      <Specimen
        title="Signal"
        description="Orange is never the only carrier of meaning. Text uses signal-text."
        bodyClassName="grid w-full grid-cols-3 gap-4"
      >
        {SIGNAL_TOKENS.map((item) => (
          <div key={item.token} className="flex flex-col gap-2">
            <div className={cn('h-14 rounded-md border border-border', item.cls)} />
            <code className="text-text-2">--{item.token}</code>
          </div>
        ))}
      </Specimen>

      <Specimen
        title="Stage progress"
        description="One diamond per real stage. Drive it from actual steps, not timers."
        bodyClassName="w-full flex-col items-center"
      >
        <StageProgress stages={STAGES} active={active} />
        <Button size="sm" onClick={() => setActive(0)}>
          Run again
        </Button>
      </Specimen>

      <Specimen title="Loading screen" bodyClassName="w-full flex-col">
        <AppLoading
          fullscreen={false}
          stages={STAGES}
          active={active}
          className="w-full border border-border"
        />
      </Specimen>
    </DesignSection>
  );
}
