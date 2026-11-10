import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { AppIcon } from '~/components/app-icon';
import { AppLoading } from '~/components/app-loading';
import { AccessWordmark, Lockup, Wordmark, type MarkProps } from '~/components/brand-mark';
import { Button } from '~/components/ui/button';
import { StageProgress } from '~/components/ui/stage-progress';
import { DesignSection, Specimen } from '~/design/specimen';
import { cn } from '~/lib/cn';
import { WORDMARKS } from './data';
import { useMark } from './context';
import { Caption, LightDark } from './panels';

function SelectedMark({ size, className, animated }: MarkProps) {
  const Mark = useMark();
  return <Mark size={size} className={className} animated={animated} />;
}

function SelectedLockup(props: ComponentProps<typeof Lockup>) {
  return <Lockup Mark={useMark()} {...props} />;
}

function Tile({
  size,
  className,
  markSize,
  children,
}: {
  size: number;
  className?: string;
  markSize: number;
  children?: ReactNode;
}) {
  return (
    <span
      className={cn('flex items-center justify-center', className)}
      style={{ width: size, height: size, borderRadius: size * 0.225 }}
    >
      {children ?? <SelectedMark size={markSize} />}
    </span>
  );
}

export function MarkSection() {
  return (
    <DesignSection
      id="mark"
      title="Selected mark"
      description="The chosen concept on light and dark, in accent and in motion."
    >
      <Specimen title="Primary mark" bodyClassName="w-full">
        <LightDark className="text-accent">
          <SelectedMark size={160} />
        </LightDark>
      </Specimen>
      <Specimen
        title="In motion"
        description="Orange light crosses the mark. At rest the mark is solid, and the mark is never redrawn or outlined."
        bodyClassName="w-full"
      >
        <LightDark>
          <SelectedMark size={160} animated />
        </LightDark>
      </Specimen>
    </DesignSection>
  );
}

export function WordmarkSection() {
  return (
    <DesignSection
      id="wordmark"
      title="Wordmark and lockups"
      description="Nunito 800, lowercase and upright, the closest stock face to the weight and roundness of the Access lettering. The logo file carries it as outlines. The byline uses the official Access wordmark, sized to the “by” beside it."
    >
      <Specimen
        title="Rounded options"
        description="Access's own lettering is custom: wide, round-bowled and slanted. These are the closest stock fonts."
        bodyClassName="w-full"
      >
        <LightDark>
          {WORDMARKS.map((item) => (
            <div key={item.id} className="flex flex-col items-center gap-2">
              <span
                style={{ fontSize: 56, lineHeight: 0.9 }}
                className={cn('text-brand lowercase', item.className)}
              >
                trails
              </span>
              <span className="text-caption opacity-70">{item.label}</span>
            </div>
          ))}
        </LightDark>
      </Specimen>
      <Specimen title="Horizontal lockup" bodyClassName="w-full">
        <LightDark>
          <SelectedLockup size={32} />
          <SelectedLockup size={32} byline={<AccessWordmark />} />
        </LightDark>
      </Specimen>
      <Specimen title="Stacked lockup" bodyClassName="w-full">
        <LightDark>
          <SelectedLockup size={36} layout="stacked" byline={<AccessWordmark />} />
        </LightDark>
      </Specimen>
      <Specimen title="Wordmark alone" bodyClassName="w-full">
        <LightDark>
          <Wordmark size={64} />
        </LightDark>
      </Specimen>
    </DesignSection>
  );
}

const SIZES = [16, 20, 24, 32, 48, 64, 96, 128] as const;

export function SizesSection() {
  return (
    <DesignSection
      id="sizes"
      title="Small sizes and one colour"
      description="The mark has to hold at 16px and work in a single colour."
    >
      <Specimen title="Scale" description="16, 20, 24, 32, 48, 64, 96, 128." bodyClassName="w-full">
        <LightDark className="items-end text-accent">
          {SIZES.map((size) => (
            <div key={size} className="flex flex-col items-center gap-1">
              <SelectedMark size={size} />
              <span className="text-caption opacity-60">{size}</span>
            </div>
          ))}
        </LightDark>
      </Specimen>
      <Specimen
        title="Colour"
        description="Orange on paper (primary), ink, navy on orange, and orange on navy."
        bodyClassName="w-full"
      >
        <div className="grid w-full grid-cols-2 gap-4 md:grid-cols-4">
          <div className="flex h-40 items-center justify-center rounded-lg border border-border bg-surface text-accent">
            <SelectedMark size={72} />
          </div>
          <div className="flex h-40 items-center justify-center rounded-lg border border-border bg-surface text-text">
            <SelectedMark size={72} />
          </div>
          <div className="flex h-40 items-center justify-center rounded-lg bg-accent text-accent-contrast">
            <SelectedMark size={72} />
          </div>
          <div className="dark flex h-40 items-center justify-center rounded-lg border border-border bg-bg text-accent">
            <SelectedMark size={72} />
          </div>
        </div>
        <Caption>
          The mark is orange and standalone, with no container, the way Access's own diamond is.
          Ink, navy on orange and orange on navy are the one-colour versions.
        </Caption>
      </Specimen>
    </DesignSection>
  );
}

export function IconSection() {
  return (
    <DesignSection
      id="icon"
      title="Favicon and app icon"
      description="The favicon is the standalone orange mark on a transparent background. Only the home-screen icon sits on a tile, because operating systems need a filled square."
    >
      <Specimen title="Favicon" bodyClassName="w-full items-end gap-6">
        <LightDark className="items-end text-accent">
          {[128, 64, 32, 16].map((size) => (
            <SelectedMark key={size} size={size} />
          ))}
        </LightDark>
      </Specimen>
      <Specimen title="Browser tab" bodyClassName="w-full">
        <LightDark>
          <div className="flex w-full max-w-xs items-center gap-2 rounded-t-lg border border-b-0 border-border bg-bg px-3 py-2 text-small">
            <SelectedMark size={16} className="text-accent" />
            <span className="truncate">trails</span>
            <AppIcon name="common.close" size={16} className="ml-auto text-text-3" />
          </div>
        </LightDark>
      </Specimen>
      <Specimen title="Home-screen icon" bodyClassName="w-full items-end gap-6">
        <Tile size={128} markSize={84} className="bg-accent text-accent-contrast" />
        <Tile size={128} markSize={84} className="bg-text text-bg" />
        <Tile size={64} markSize={42} className="bg-accent text-accent-contrast" />
      </Specimen>
    </DesignSection>
  );
}

const STAGES = [
  'Pulling the transaction record',
  'Matching ledger entries',
  'Checking the settlement trail',
  'Drafting the resolution',
] as const;

export function MotionSection() {
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (active >= STAGES.length) return;
    const timer = window.setTimeout(() => setActive((value) => value + 1), 1600);
    return () => window.clearTimeout(timer);
  }, [active]);

  return (
    <DesignSection
      id="motion"
      title="Loader"
      description="The selected mark inside the loading screen, with one progress diamond per real stage."
    >
      <Specimen title="Loading screen" bodyClassName="w-full flex-col">
        <AppLoading
          fullscreen={false}
          stages={STAGES}
          active={active}
          className="w-full border border-border"
        />
        <Button size="sm" onClick={() => setActive(0)}>
          Run again
        </Button>
      </Specimen>
      <Specimen title="Progress diamonds on their own" bodyClassName="w-full flex-col items-center">
        <StageProgress stages={STAGES} active={active} />
      </Specimen>
    </DesignSection>
  );
}

const MISUSE: { label: string; style: React.CSSProperties; className?: string }[] = [
  { label: 'Do not rotate', style: { transform: 'rotate(18deg)' } },
  { label: 'Do not stretch', style: { transform: 'scaleX(1.5)' } },
  { label: 'Do not add effects', style: {}, className: 'drop-shadow-lg' },
  { label: 'Do not use low contrast', style: {}, className: 'text-text-3 opacity-40' },
];

export function UsageSection() {
  return (
    <DesignSection
      id="usage"
      title="Clear space and misuse"
      description="Keep clear space of a quarter of the mark on every side."
    >
      <Specimen title="Clear space" bodyClassName="w-full">
        <LightDark className="text-accent">
          <div className="relative p-8">
            <div className="absolute inset-0 border border-dashed border-accent" />
            <div className="absolute inset-8 border border-dashed border-border-strong" />
            <SelectedMark size={128} />
          </div>
        </LightDark>
      </Specimen>
      <Specimen title="Misuse" bodyClassName="w-full">
        <div className="grid w-full grid-cols-2 gap-4 md:grid-cols-4">
          {MISUSE.map((item) => (
            <div
              key={item.label}
              className="flex flex-col items-center gap-3 rounded-lg border border-border bg-surface p-5 text-accent"
            >
              <span className="flex h-24 items-center justify-center">
                <span style={item.style} className="inline-flex">
                  <SelectedMark size={64} className={item.className} />
                </span>
              </span>
              <span className="text-small text-danger">{item.label}</span>
            </div>
          ))}
        </div>
      </Specimen>
    </DesignSection>
  );
}
