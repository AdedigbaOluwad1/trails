import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, GaugeChart, HeatmapChart, LineChart } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkPointComponent,
  PolarComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';
import { cn } from '~/lib/cn';

echarts.use([
  AriaComponent,
  BarChart,
  GaugeChart,
  GridComponent,
  HeatmapChart,
  LegendComponent,
  LineChart,
  MarkAreaComponent,
  MarkPointComponent,
  PolarComponent,
  SVGRenderer,
  TooltipComponent,
  VisualMapComponent,
]);

export interface ChartTokens {
  text: string;
  text2: string;
  text3: string;
  border: string;
  surface: string;
  surface3: string;
  accent: string;
  aiFrom: string;
  aiTo: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  fontSans: string;
  fontMono: string;
}

const TOKEN_VARIABLES: Record<keyof ChartTokens, string> = {
  text: '--text',
  text2: '--text-2',
  text3: '--text-3',
  border: '--border',
  surface: '--surface',
  surface3: '--surface-3',
  accent: '--accent',
  aiFrom: '--ai-from',
  aiTo: '--ai-to',
  success: '--success',
  warning: '--warning',
  danger: '--danger',
  info: '--info',
  fontSans: '--font-sans',
  fontMono: '--font-mono',
};

export function readTokens(element: Element): ChartTokens {
  const styles = getComputedStyle(element);
  const entries = Object.entries(TOKEN_VARIABLES).map(([key, variable]) => [
    key,
    styles.getPropertyValue(variable).trim(),
  ]);
  return Object.fromEntries(entries) as unknown as ChartTokens;
}

export function withAlpha(hex: string, alpha: number) {
  const value = hex.replace('#', '');
  const full =
    value.length === 3
      ? value
          .split('')
          .map((c) => c + c)
          .join('')
      : value;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function tooltipStyle(t: ChartTokens) {
  return {
    backgroundColor: t.surface,
    borderColor: t.border,
    borderWidth: 1,
    padding: [8, 12],
    extraCssText: 'border-radius: 8px; box-shadow: 0 8px 24px -8px rgba(0, 25, 51, 0.25);',
    textStyle: { color: t.text, fontFamily: t.fontSans, fontSize: 13 },
  };
}

interface EChartProps {
  build: (tokens: ChartTokens) => EChartsCoreOption;
  label: string;
  summary: string;
  height?: number;
  className?: string;
}

export function EChart({ build, label, summary, height = 220, className }: EChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const [themeVersion, setThemeVersion] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = echarts.init(host, undefined, { renderer: 'svg' });
    chartRef.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(host);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const observer = new MutationObserver(() => setThemeVersion((version) => version + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    const chart = chartRef.current;
    if (!host || !chart) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const option = build(readTokens(host));
    chart.setOption(
      {
        animation: !reduceMotion,
        animationDuration: 700,
        animationEasing: 'cubicOut',
        textStyle: { fontFamily: getComputedStyle(host).fontFamily },
        aria: { enabled: false },
        ...option,
      },
      { notMerge: true },
    );
  }, [build, themeVersion]);

  return (
    <div role="img" aria-label={`${label}. ${summary}`} className={cn('w-full', className)}>
      <div ref={hostRef} aria-hidden="true" style={{ height }} />
    </div>
  );
}
