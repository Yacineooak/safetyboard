'use client';

import { SEVERITIES } from '@safetyboard/shared';
import { useReducedMotion } from 'motion/react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import type { WeekCounts } from '@/lib/dashboard';
import { formatDate } from '@/lib/format';
import { SEVERITY } from '@/lib/labels';

/*
 * The drawn charts (Recharts), the heaviest code on the dashboard. They are decorative: each
 * figure's caption and table (charts.tsx) carry the numbers. lazy-plot.tsx loads this module
 * only when a chart is about to scroll into view.
 */

const AXIS = { fill: 'var(--sb-color-text-muted)', fontSize: 12 };
const TOOLTIP = {
  contentStyle: {
    background: 'var(--sb-color-surface)',
    border: '1px solid var(--sb-color-border)',
    borderRadius: 'var(--sb-radius-md)',
    color: 'var(--sb-color-text)',
    fontSize: 13,
  },
  cursor: { fill: 'var(--sb-color-sunken)' },
};

const shortWeek = (week: string) => formatDate(week).replace(/ \d{4}$/, '');

/** Incidents per week, stacked by severity. */
export function SeverityTrendPlot({ data }: { readonly data: readonly WeekCounts[] }) {
  const reduced = useReducedMotion() ?? false;
  return (
    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height: 256 }}>
      <BarChart
        data={[...data]}
        margin={{ top: 8, right: 8, bottom: 0, left: -16 }}
        // The table is the accessible version; Recharts' keyboard layer would make the hidden
        // chart focusable.
        accessibilityLayer={false}
      >
        <CartesianGrid vertical={false} stroke="var(--sb-color-border)" />
        <XAxis
          dataKey="week"
          tickFormatter={shortWeek}
          tick={AXIS}
          tickLine={false}
          axisLine={false}
        />
        <YAxis allowDecimals={false} tick={AXIS} tickLine={false} axisLine={false} />
        <Tooltip
          {...TOOLTIP}
          labelFormatter={(week: unknown) =>
            typeof week === 'string' ? `Week of ${formatDate(week)}` : ''
          }
        />
        <Legend
          wrapperStyle={{ fontSize: 12 }}
          // Least to most severe, as the bars stack.
          itemSorter={(item) => SEVERITIES.indexOf(item.dataKey as (typeof SEVERITIES)[number])}
        />
        {SEVERITIES.map((severity) => (
          <Bar
            key={severity}
            dataKey={severity}
            name={SEVERITY[severity].label}
            stackId="severity"
            fill={`var(--sb-color-chart-${severity})`}
            isAnimationActive={!reduced}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Incidents per site. */
export function SitesPlot({
  data,
}: {
  readonly data: readonly { readonly site: string; readonly count: number }[];
}) {
  const reduced = useReducedMotion() ?? false;
  return (
    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 400, height: 256 }}>
      <BarChart
        data={[...data]}
        layout="vertical"
        accessibilityLayer={false}
        margin={{ top: 8, right: 16, bottom: 0, left: 8 }}
      >
        <CartesianGrid horizontal={false} stroke="var(--sb-color-border)" />
        <XAxis type="number" allowDecimals={false} tick={AXIS} tickLine={false} axisLine={false} />
        <YAxis
          type="category"
          dataKey="site"
          width={120}
          tick={AXIS}
          tickLine={false}
          axisLine={false}
        />
        <Tooltip {...TOOLTIP} />
        <Bar
          dataKey="count"
          name="Incidents"
          fill="var(--sb-color-accent)"
          radius={[0, 4, 4, 0]}
          isAnimationActive={!reduced}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
