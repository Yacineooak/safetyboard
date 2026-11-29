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

/** The numbers behind a chart, for anyone who cannot see it or prefers a table. */
function ChartData({
  caption,
  head,
  rows,
}: {
  readonly caption: string;
  readonly head: readonly string[];
  readonly rows: readonly (readonly (string | number)[])[];
}) {
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-text-muted">Show the numbers</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {head.map((cell) => (
                <th key={cell} scope="col" className="px-2 py-1 font-semibold">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={String(row[0])} className="border-t border-border">
                {row.map((cell, index) => (
                  <td key={`${String(row[0])}-${String(index)}`} className="px-2 py-1">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

const shortWeek = (week: string) => formatDate(week).replace(/ \d{4}$/, '');

/** Incidents per week, stacked by severity, over twelve weeks. */
export function SeverityTrendChart({ data }: { readonly data: readonly WeekCounts[] }) {
  const reduced = useReducedMotion() ?? false;
  const total = data.reduce(
    (sum, week) => sum + SEVERITIES.reduce((s, key) => s + week[key], 0),
    0,
  );
  return (
    <figure>
      <figcaption className="sr-only">
        Incidents reported per week over the last twelve weeks, by severity: {total} in total.
      </figcaption>
      <div className="h-64" aria-hidden="true">
        <ResponsiveContainer
          width="100%"
          height="100%"
          initialDimension={{ width: 600, height: 256 }}
        >
          <BarChart
            data={[...data]}
            margin={{ top: 8, right: 8, bottom: 0, left: -16 }}
            // The table below is the accessible version; Recharts' keyboard layer would make
            // the hidden chart focusable.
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
      </div>
      <ChartData
        caption="Incidents per week by severity"
        head={['Week of', ...SEVERITIES.map((severity) => SEVERITY[severity].label)]}
        rows={data.map((week) => [
          formatDate(week.week),
          ...SEVERITIES.map((severity) => week[severity]),
        ])}
      />
    </figure>
  );
}

/** Incidents per site over the same twelve weeks. */
export function SitesChart({
  data,
}: {
  readonly data: readonly { readonly site: string; readonly count: number }[];
}) {
  const reduced = useReducedMotion() ?? false;
  return (
    <figure>
      <figcaption className="sr-only">Incidents per site over the last twelve weeks.</figcaption>
      <div className="h-64" aria-hidden="true">
        <ResponsiveContainer
          width="100%"
          height="100%"
          initialDimension={{ width: 400, height: 256 }}
        >
          <BarChart
            data={[...data]}
            layout="vertical"
            accessibilityLayer={false}
            margin={{ top: 8, right: 16, bottom: 0, left: 8 }}
          >
            <CartesianGrid horizontal={false} stroke="var(--sb-color-border)" />
            <XAxis
              type="number"
              allowDecimals={false}
              tick={AXIS}
              tickLine={false}
              axisLine={false}
            />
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
      </div>
      <ChartData
        caption="Incidents per site"
        head={['Site', 'Incidents']}
        rows={data.map((row) => [row.site, row.count])}
      />
    </figure>
  );
}
