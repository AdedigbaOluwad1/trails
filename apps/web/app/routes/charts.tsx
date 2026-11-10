import { Link } from 'react-router';
import { AreaChart } from '~/components/charts/area-chart';
import { StackedBars } from '~/components/charts/stacked-bars';
import {
  ConfidenceGauge,
  OutcomeBars,
  ThroughputChart,
  ThroughputClock,
  ThroughputColumns,
  ThroughputHeatmap,
  ThroughputSteps,
  TrendSpark,
} from '~/components/echarts/charts';
import { Lockup } from '~/components/brand-mark';
import { ConfidenceArc } from '~/components/ui/confidence-meter';
import { KpiCard } from '~/components/ui/kpi-card';
import { SegmentedControl } from '~/components/ui/segmented-control';
import { useTheme } from '~/lib/theme';
import { DesignSection, Specimen } from '~/design/specimen';
import { AREA_DATA, SPARK_DATA, STACK_ROWS, STACK_SEGMENTS } from '~/design/sample';

const THEME_OPTIONS = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const;

const NAV = [
  { id: 'gradient', label: 'AI gradient' },
  { id: 'echarts', label: 'ECharts designs' },
  { id: 'throughput', label: 'Throughput options' },
  { id: 'compare', label: 'Current vs ECharts' },
] as const;

export function meta() {
  return [{ title: 'Charts · trails' }];
}

function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-lg border border-border bg-surface p-5 shadow-card ${className ?? ''}`}
    >
      {children}
    </div>
  );
}

function GradientSection() {
  return (
    <DesignSection
      id="gradient"
      title="AI gradient"
      description="The gradient is now a ramp of the primary orange. It marks what the agent produced: the decision card edge, the confidence arc, the trace icons and every chart line."
    >
      <Specimen title="Ramp" bodyClassName="w-full flex-col">
        <div className="h-16 w-full rounded-lg bg-(image:--ai-gradient)" />
        <div className="flex w-full justify-between text-caption text-text-3">
          <span>from · deep orange</span>
          <span>to · soft amber</span>
        </div>
      </Specimen>
      <Specimen
        title="In use"
        description="Edge of the decision card, confidence arc and the chart line share the same ramp."
        bodyClassName="w-full items-center gap-8"
      >
        <div className="flex w-56 flex-col overflow-hidden rounded-lg border border-border bg-surface">
          <div aria-hidden="true" className="h-0.5 bg-(image:--ai-gradient)" />
          <div className="p-4 text-small text-text-2">Decision card edge</div>
        </div>
        <ConfidenceArc value={0.96} threshold={0.9} />
        <span className="flex size-7 items-center justify-center rounded-full bg-(image:--ai-gradient) p-px">
          <span className="size-full rounded-full bg-surface" />
        </span>
      </Specimen>
    </DesignSection>
  );
}

function EChartsSection() {
  return (
    <DesignSection
      id="echarts"
      title="ECharts designs"
      description="Same tokens, SVG renderer, no axis lines, dotted guides, soft area under an orange line, rounded stacked bars and a tooltip that matches our popovers. Colours are read from the CSS variables, so light, dark and the side-by-side view all follow."
    >
      <Specimen title="Cases handled" bodyClassName="w-full flex-col">
        <Panel className="w-full">
          <ThroughputChart data={AREA_DATA} />
        </Panel>
      </Specimen>
      <Specimen
        title="Outcome by dispute type"
        description="Rounded segments with a surface-coloured gap, total at the end of each bar."
        bodyClassName="w-full flex-col"
      >
        <Panel className="w-full">
          <OutcomeBars segments={STACK_SEGMENTS} rows={STACK_ROWS} />
        </Panel>
      </Specimen>
      <Specimen
        title="Confidence gauge"
        description="A half ring in the AI gradient, with the policy threshold under the number."
        bodyClassName="w-full gap-4"
      >
        <Panel className="w-56">
          <ConfidenceGauge value={0.96} threshold={0.9} />
        </Panel>
        <Panel className="w-56">
          <ConfidenceGauge value={0.78} threshold={0.9} />
        </Panel>
        <Panel className="w-56">
          <ConfidenceGauge value={0.42} threshold={0.9} />
        </Panel>
      </Specimen>
      <Specimen title="KPI with trend" bodyClassName="w-full gap-4">
        <KpiCard
          label="Auto-resolved"
          value={68}
          format={(v) => `${Math.round(v)}%`}
          context="Up 4 points"
          chart={<TrendSpark data={SPARK_DATA} label="Auto-resolved trend" className="w-24" />}
          className="w-72"
        />
      </Specimen>
    </DesignSection>
  );
}

function ThroughputOptions() {
  return (
    <DesignSection
      id="throughput"
      title="Throughput options"
      description="Four other ways to show cases handled. Each answers a slightly different question."
    >
      <Specimen
        title="Columns"
        description="Best for comparing hours at a glance. The busiest hour is the only solid bar."
        bodyClassName="w-full flex-col"
      >
        <Panel className="w-full">
          <ThroughputColumns data={AREA_DATA} />
        </Panel>
      </Specimen>
      <Specimen
        title="Steps with working hours"
        description="Reads as volume held per hour rather than a smooth trend, with the working day shaded."
        bodyClassName="w-full flex-col"
      >
        <Panel className="w-full">
          <ThroughputSteps data={AREA_DATA} />
        </Panel>
      </Specimen>
      <Specimen
        title="Weekday by hour heatmap"
        description="Shows the weekly rhythm, so staffing gaps stand out. Colour is the orange ramp."
        bodyClassName="w-full flex-col"
      >
        <Panel className="w-full">
          <ThroughputHeatmap />
        </Panel>
      </Specimen>
      <Specimen
        title="24 hour clock"
        description="Compact and memorable, but harder to read exact values. Better as a small summary than a main chart."
        bodyClassName="w-full gap-4"
      >
        <Panel className="w-96">
          <ThroughputClock data={AREA_DATA} />
        </Panel>
      </Specimen>
    </DesignSection>
  );
}

function CompareSection() {
  return (
    <DesignSection
      id="compare"
      title="Current vs ECharts"
      description="Left is the hand-built SVG chart we ship today. Right is the ECharts version."
    >
      <Specimen title="Cases handled" bodyClassName="w-full gap-4">
        <Panel className="min-w-0 flex-1">
          <AreaChart data={AREA_DATA} label="Cases handled per hour" height={220} />
        </Panel>
        <Panel className="min-w-0 flex-1">
          <ThroughputChart data={AREA_DATA} />
        </Panel>
      </Specimen>
      <Specimen title="Outcome by dispute type" bodyClassName="w-full gap-4">
        <Panel className="min-w-0 flex-1">
          <StackedBars segments={STACK_SEGMENTS} rows={STACK_ROWS} />
        </Panel>
        <Panel className="min-w-0 flex-1">
          <OutcomeBars segments={STACK_SEGMENTS} rows={STACK_ROWS} />
        </Panel>
      </Specimen>
    </DesignSection>
  );
}

export default function Charts() {
  const { preference, setPreference } = useTheme();

  return (
    <div className="min-h-dvh bg-bg text-text">
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-4 border-b border-border bg-surface px-6 py-3">
        <div className="flex items-center gap-4">
          <Lockup size={20} />
          <span className="text-small text-text-3">Charts exploration</span>
          <Link to="/" className="rounded-sm text-small text-brand underline underline-offset-4">
            Design system
          </Link>
        </div>
        <SegmentedControl
          label="Theme"
          options={THEME_OPTIONS}
          value={preference}
          onChange={setPreference}
        />
      </header>
      <div className="mx-auto flex max-w-360 gap-8 px-6 py-10">
        <nav
          aria-label="Chart sections"
          className="sticky top-24 hidden h-fit w-44 shrink-0 flex-col gap-1 lg:flex"
        >
          {NAV.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              className="rounded-md px-3 py-1.5 text-small text-text-2 transition-colors duration-fast ease-standard hover:bg-surface-2 hover:text-text"
            >
              {item.label}
            </a>
          ))}
        </nav>
        <main className="flex min-w-0 flex-1 flex-col gap-16">
          <GradientSection />
          <EChartsSection />
          <ThroughputOptions />
          <CompareSection />
        </main>
      </div>
    </div>
  );
}
