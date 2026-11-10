import { useMemo } from 'react';
import type { AreaPoint } from '~/components/charts/area-chart';
import type { StackRow, StackSegment } from '~/components/charts/stacked-bars';
import { EChart, tooltipStyle, withAlpha, type ChartTokens } from './echart';

const horizontalGradient = (from: string, to: string) => ({
  type: 'linear' as const,
  x: 0,
  y: 0,
  x2: 1,
  y2: 0,
  colorStops: [
    { offset: 0, color: from },
    { offset: 1, color: to },
  ],
});

const verticalFade = (color: string, top: number) => ({
  type: 'linear' as const,
  x: 0,
  y: 0,
  x2: 0,
  y2: 1,
  colorStops: [
    { offset: 0, color: withAlpha(color, top) },
    { offset: 1, color: withAlpha(color, 0) },
  ],
});

interface ThroughputProps {
  data: readonly AreaPoint[];
  height?: number;
  className?: string;
}

export function ThroughputChart({ data, height = 220, className }: ThroughputProps) {
  const build = useMemo(
    () => (t: ChartTokens) => {
      const peak = data.reduce((best, d, i) => (d.value > data[best]!.value ? i : best), 0);
      return {
        grid: { left: 8, right: 12, top: 28, bottom: 4, containLabel: true },
        tooltip: {
          trigger: 'axis',
          ...tooltipStyle(t),
          axisPointer: { type: 'line', lineStyle: { color: t.border, type: 'dashed' } },
          formatter: (params: { name: string; value: number }[]) =>
            `<span style="color:${t.text3}">${params[0]!.name}</span><br/><b style="font-variant-numeric:tabular-nums">${params[0]!.value}</b> cases`,
        },
        xAxis: {
          type: 'category',
          data: data.map((d) => d.label),
          boundaryGap: false,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: {
            color: t.text3,
            fontSize: 12,
            interval: 5,
            margin: 12,
          },
        },
        yAxis: {
          type: 'value',
          splitNumber: 3,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: t.text3, fontSize: 12 },
          splitLine: { lineStyle: { color: t.border, type: [3, 4] } },
        },
        series: [
          {
            type: 'line',
            data: data.map((d) => d.value),
            smooth: 0.35,
            showSymbol: false,
            symbolSize: 10,
            lineStyle: { width: 3, color: horizontalGradient(t.aiFrom, t.aiTo), cap: 'round' },
            itemStyle: { color: t.aiTo, borderColor: t.surface, borderWidth: 3 },
            areaStyle: { color: verticalFade(t.accent, 0.3) },
            emphasis: { focus: 'series' },
            markPoint: {
              symbol: 'circle',
              symbolSize: 10,
              itemStyle: { color: t.aiTo, borderColor: t.surface, borderWidth: 3 },
              label: {
                show: true,
                position: 'top',
                distance: 8,
                color: t.text2,
                fontSize: 12,
                formatter: (p: { value: number }) => `Peak ${p.value}`,
              },
              data: [{ coord: [peak, data[peak]!.value], value: data[peak]!.value }],
            },
          },
        ],
      };
    },
    [data],
  );
  const peak = Math.max(...data.map((d) => d.value));
  return (
    <EChart
      build={build}
      label="Cases handled per hour"
      summary={`${data.length} hourly values, peaking at ${peak} cases.`}
      height={height}
      className={className}
    />
  );
}

const TONE_KEY = {
  success: 'success',
  warning: 'warning',
  info: 'info',
  accent: 'accent',
  neutral: 'text3',
  danger: 'danger',
} as const;

interface OutcomeProps {
  segments: readonly StackSegment[];
  rows: readonly StackRow[];
  height?: number;
  className?: string;
}

export function OutcomeBars({ segments, rows, height = 260, className }: OutcomeProps) {
  const build = useMemo(
    () => (t: ChartTokens) => ({
      grid: { left: 8, right: 36, top: 36, bottom: 4, containLabel: true },
      legend: {
        top: 0,
        left: 0,
        icon: 'circle',
        itemWidth: 8,
        itemHeight: 8,
        itemGap: 16,
        textStyle: { color: t.text2, fontSize: 12 },
      },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        axisPointer: { type: 'shadow', shadowStyle: { color: withAlpha(t.text3, 0.1) } },
      },
      xAxis: { type: 'value', show: false },
      yAxis: {
        type: 'category',
        inverse: true,
        data: rows.map((r) => r.label),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: t.text2, fontSize: 13, margin: 16 },
      },
      series: segments.map((segment, index) => ({
        name: segment.label,
        type: 'bar',
        stack: 'total',
        barWidth: 14,
        data: rows.map((r) => r.values[segment.key] ?? 0),
        itemStyle: {
          color: t[TONE_KEY[segment.tone]],
          borderColor: t.surface,
          borderWidth: 2,
          borderRadius: 7,
        },
        label:
          index === segments.length - 1
            ? {
                show: true,
                position: 'right',
                color: t.text2,
                fontSize: 12,
                formatter: (p: { dataIndex: number }) =>
                  String(
                    segments.reduce((sum, s) => sum + (rows[p.dataIndex]!.values[s.key] ?? 0), 0),
                  ),
              }
            : { show: false },
        emphasis: { focus: 'series' },
      })),
    }),
    [segments, rows],
  );
  return (
    <EChart
      build={build}
      label="Outcome by dispute type"
      summary={rows
        .map(
          (r) =>
            `${r.label}: ${segments.map((s) => `${r.values[s.key] ?? 0} ${s.label}`).join(', ')}`,
        )
        .join('. ')}
      height={height}
      className={className}
    />
  );
}

interface SparkProps {
  data: readonly number[];
  label: string;
  height?: number;
  className?: string;
}

export function TrendSpark({ data, label, height = 40, className }: SparkProps) {
  const build = useMemo(
    () => (t: ChartTokens) => ({
      grid: { left: 4, right: 8, top: 6, bottom: 6 },
      xAxis: { type: 'category', show: false, boundaryGap: false, data: data.map((_, i) => i) },
      yAxis: { type: 'value', show: false, scale: true },
      series: [
        {
          type: 'line',
          data,
          smooth: 0.4,
          symbol: 'none',
          lineStyle: { width: 2.5, color: horizontalGradient(t.aiFrom, t.aiTo), cap: 'round' },
          areaStyle: { color: verticalFade(t.accent, 0.22) },
          markPoint: {
            symbol: 'circle',
            symbolSize: 8,
            itemStyle: { color: t.aiTo, borderColor: t.surface, borderWidth: 2 },
            label: { show: false },
            data: [{ coord: [data.length - 1, data[data.length - 1]!] }],
          },
        },
      ],
    }),
    [data],
  );
  return (
    <EChart
      build={build}
      label={label}
      summary={`Rising from ${data[0]} to ${data[data.length - 1]}.`}
      height={height}
      className={className}
    />
  );
}

interface GaugeProps {
  value: number;
  threshold?: number;
  className?: string;
}

export function ConfidenceGauge({ value, threshold, className }: GaugeProps) {
  const build = useMemo(
    () => (t: ChartTokens) => ({
      series: [
        {
          type: 'gauge',
          startAngle: 190,
          endAngle: -10,
          center: ['50%', '72%'],
          radius: '118%',
          min: 0,
          max: 100,
          progress: {
            show: true,
            roundCap: true,
            width: 12,
            itemStyle: { color: horizontalGradient(t.aiFrom, t.aiTo) },
          },
          axisLine: { roundCap: true, lineStyle: { width: 12, color: [[1, t.surface3]] } },
          pointer: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { show: false },
          anchor: { show: false },
          title: {
            offsetCenter: [0, '34%'],
            color: t.text3,
            fontSize: 12,
            fontFamily: t.fontSans,
          },
          detail: {
            offsetCenter: [0, '-4%'],
            valueAnimation: true,
            fontSize: 28,
            fontWeight: 700,
            color: t.text,
            fontFamily: t.fontSans,
            formatter: '{value}%',
          },
          data: [
            {
              value: Math.round(value * 100),
              name:
                threshold === undefined
                  ? 'confidence'
                  : `threshold ${Math.round(threshold * 100)}%`,
            },
          ],
        },
      ],
    }),
    [value, threshold],
  );
  return (
    <EChart
      build={build}
      label="Agent confidence"
      summary={`${Math.round(value * 100)} percent${threshold === undefined ? '' : `, policy threshold ${Math.round(threshold * 100)} percent`}.`}
      height={150}
      className={className}
    />
  );
}

const axisBase = (t: ChartTokens) => ({
  axisLine: { show: false },
  axisTick: { show: false },
  axisLabel: { color: t.text3, fontSize: 12 },
});

export function ThroughputColumns({ data, height = 220, className }: ThroughputProps) {
  const build = useMemo(
    () => (t: ChartTokens) => {
      const peak = Math.max(...data.map((d) => d.value));
      return {
        grid: { left: 8, right: 8, top: 12, bottom: 4, containLabel: true },
        tooltip: {
          trigger: 'axis',
          ...tooltipStyle(t),
          axisPointer: { type: 'shadow', shadowStyle: { color: withAlpha(t.text3, 0.1) } },
        },
        xAxis: {
          type: 'category',
          data: data.map((d) => d.label),
          ...axisBase(t),
          axisLabel: { color: t.text3, fontSize: 12, interval: 5, margin: 12 },
        },
        yAxis: {
          type: 'value',
          splitNumber: 3,
          ...axisBase(t),
          splitLine: { lineStyle: { color: t.border, type: [3, 4] } },
        },
        series: [
          {
            type: 'bar',
            data: data.map((d) => ({
              value: d.value,
              itemStyle: {
                color:
                  d.value === peak
                    ? {
                        type: 'linear' as const,
                        x: 0,
                        y: 0,
                        x2: 0,
                        y2: 1,
                        colorStops: [
                          { offset: 0, color: t.aiTo },
                          { offset: 1, color: t.aiFrom },
                        ],
                      }
                    : withAlpha(t.text3, 0.45),
                borderRadius: [6, 6, 2, 2],
              },
            })),
            barWidth: '58%',
            emphasis: { itemStyle: { color: t.accent } },
          },
        ],
      };
    },
    [data],
  );
  return (
    <EChart
      build={build}
      label="Cases handled per hour, as columns"
      summary={`${data.length} hourly values, peaking at ${Math.max(...data.map((d) => d.value))} cases.`}
      height={height}
      className={className}
    />
  );
}

export function ThroughputSteps({ data, height = 220, className }: ThroughputProps) {
  const build = useMemo(
    () => (t: ChartTokens) => ({
      grid: { left: 8, right: 12, top: 28, bottom: 4, containLabel: true },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        axisPointer: { type: 'line', lineStyle: { color: t.border, type: 'dashed' } },
      },
      xAxis: {
        type: 'category',
        data: data.map((d) => d.label),
        boundaryGap: false,
        ...axisBase(t),
        axisLabel: { color: t.text3, fontSize: 12, interval: 5, margin: 12 },
      },
      yAxis: {
        type: 'value',
        splitNumber: 3,
        ...axisBase(t),
        splitLine: { lineStyle: { color: t.border, type: [3, 4] } },
      },
      series: [
        {
          type: 'line',
          step: 'middle',
          data: data.map((d) => d.value),
          showSymbol: false,
          lineStyle: { width: 3, color: horizontalGradient(t.aiFrom, t.aiTo) },
          areaStyle: { color: verticalFade(t.accent, 0.26) },
          markArea: {
            silent: true,
            itemStyle: { color: withAlpha(t.info, 0.07) },
            label: { color: t.text3, fontSize: 12, position: 'insideTop' },
            data: [[{ name: 'Working hours', xAxis: '09:00' }, { xAxis: '18:00' }]],
          },
        },
      ],
    }),
    [data],
  );
  return (
    <EChart
      build={build}
      label="Cases handled per hour, as steps"
      summary="Hourly throughput as a stepped line, with working hours 09:00 to 18:00 shaded."
      height={height}
      className={className}
    />
  );
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const HOURS = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`);

const HEAT_DATA: [number, number, number][] = DAYS.flatMap((_, day) =>
  HOURS.map((_, hour): [number, number, number] => {
    const working = hour >= 8 && hour <= 18 ? 12 : 2;
    const weekend = day >= 5 ? 0.35 : 1;
    const wave = 4 * Math.sin((hour + day * 2) / 2.6);
    return [hour, day, Math.max(0, Math.round((working + wave + (hour % 4)) * weekend))];
  }),
);

export function ThroughputHeatmap({
  height = 260,
  className,
  data,
}: {
  height?: number;
  className?: string;
  data?: readonly (readonly number[])[];
}) {
  const cells = useMemo(
    () =>
      data
        ? data.flatMap((line, day) =>
            line.map((value, hour): [number, number, number] => [hour, day, value]),
          )
        : HEAT_DATA,
    [data],
  );
  const peak = useMemo(() => Math.max(1, ...cells.map((cell) => cell[2])), [cells]);
  const summary = useMemo(() => {
    if (!data) return 'Busiest on weekday working hours, quiet overnight and at weekends.';
    const best = cells.reduce(
      (top, cell) => (cell[2] > top[2] ? cell : top),
      cells[0] ?? [0, 0, 0],
    );
    return best[2] === 0
      ? 'No cases opened in this period.'
      : `Busiest on ${DAYS[best[1]]} at ${HOURS[best[0]]}, with ${best[2]} cases.`;
  }, [cells, data]);
  const build = useMemo(
    () => (t: ChartTokens) => ({
      grid: { left: 8, right: 8, top: 8, bottom: 4, containLabel: true },
      tooltip: {
        ...tooltipStyle(t),
        formatter: (p: { value: [number, number, number] }) =>
          `<span style="color:${t.text3}">${DAYS[p.value[1]]} ${HOURS[p.value[0]]}</span><br/><b>${p.value[2]}</b> cases`,
      },
      xAxis: {
        type: 'category',
        data: HOURS,
        splitArea: { show: false },
        ...axisBase(t),
        axisLabel: { color: t.text3, fontSize: 12, interval: 5, margin: 10 },
      },
      yAxis: {
        type: 'category',
        data: DAYS,
        inverse: true,
        ...axisBase(t),
        axisLabel: { color: t.text2, fontSize: 12, margin: 12 },
      },
      visualMap: {
        show: false,
        min: 0,
        max: peak,
        inRange: { color: [withAlpha(t.accent, 0.08), t.aiTo, t.aiFrom] },
      },
      series: [
        {
          type: 'heatmap',
          data: cells,
          itemStyle: { borderColor: t.surface, borderWidth: 3, borderRadius: 6 },
          emphasis: { itemStyle: { borderColor: t.text2 } },
        },
      ],
    }),
    [cells, peak],
  );
  return (
    <EChart
      build={build}
      label="Cases opened by weekday and hour"
      summary={summary}
      height={height}
      className={className}
    />
  );
}

export function ThroughputClock({ data, height = 280, className }: ThroughputProps) {
  const build = useMemo(
    () => (t: ChartTokens) => {
      const peak = Math.max(...data.map((d) => d.value));
      return {
        tooltip: { trigger: 'item', ...tooltipStyle(t) },
        polar: { radius: ['24%', '72%'], center: ['50%', '50%'] },
        angleAxis: {
          type: 'category',
          data: data.map((d) => d.label),
          startAngle: 90,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: t.text3, fontSize: 11, interval: 2 },
        },
        radiusAxis: { show: false, max: peak * 1.1 },
        series: [
          {
            type: 'bar',
            coordinateSystem: 'polar',
            data: data.map((d) => ({
              value: d.value,
              itemStyle: {
                color: withAlpha(t.accent, 0.25 + 0.75 * (d.value / peak)),
                borderRadius: 4,
              },
            })),
            barCategoryGap: '18%',
          },
        ],
      };
    },
    [data],
  );
  return (
    <EChart
      build={build}
      label="Cases handled per hour, around a 24 hour clock"
      summary="Hourly throughput arranged around a clock, with busier hours drawn longer and more saturated."
      height={height}
      className={className}
    />
  );
}
