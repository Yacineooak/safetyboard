import { SEVERITIES } from '@safetyboard/shared';

import type { WeekCounts } from '@/lib/dashboard';
import { formatDate } from '@/lib/format';
import { SEVERITY } from '@/lib/labels';

import { LazyPlot } from './lazy-plot';

/*
 * The dashboard's charts as figures: a caption and a table of the numbers, rendered on the
 * server, and the drawing, loaded in the browser when it comes into view (lazy-plot.tsx).
 */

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

/** Incidents per week, stacked by severity, over twelve weeks. */
export function SeverityTrendChart({ data }: { readonly data: readonly WeekCounts[] }) {
  const total = data.reduce(
    (sum, week) => sum + SEVERITIES.reduce((s, key) => s + week[key], 0),
    0,
  );
  return (
    <figure>
      <figcaption className="sr-only">
        Incidents reported per week over the last twelve weeks, by severity: {total} in total.
      </figcaption>
      <LazyPlot kind="trend" data={data} />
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
  return (
    <figure>
      <figcaption className="sr-only">Incidents per site over the last twelve weeks.</figcaption>
      <LazyPlot kind="sites" data={data} />
      <ChartData
        caption="Incidents per site"
        head={['Site', 'Incidents']}
        rows={data.map((row) => [row.site, row.count])}
      />
    </figure>
  );
}
