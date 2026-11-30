'use client';

import dynamic from 'next/dynamic';
import { startTransition, useEffect, useRef, useState } from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import type { WeekCounts } from '@/lib/dashboard';

/** The space a chart takes, drawn or not, so nothing shifts when it arrives. */
function Placeholder() {
  return <Skeleton className="h-full w-full" />;
}

// Recharts only loads with the first chart that comes near the viewport: on a phone the charts
// sit below the fold, and their code would otherwise block the main thread during start-up.
const SeverityTrendPlot = dynamic(
  () => import('./chart-plots').then((module) => module.SeverityTrendPlot),
  { ssr: false, loading: Placeholder },
);
const SitesPlot = dynamic(() => import('./chart-plots').then((module) => module.SitesPlot), {
  ssr: false,
  loading: Placeholder,
});

/**
 * How far ahead of the viewport a chart starts loading: none. On a phone the charts sit just
 * below the first screen, and any look-ahead would load them during start-up after all; the
 * placeholder keeps their space while they arrive.
 */
export const LOAD_AHEAD = '0px';

export type Plot =
  | { readonly kind: 'trend'; readonly data: readonly WeekCounts[] }
  | {
      readonly kind: 'sites';
      readonly data: readonly { readonly site: string; readonly count: number }[];
    };

/**
 * A chart's drawing, loaded once it enters the viewport (LOAD_AHEAD). Hidden from assistive
 * technology: the figure's caption and table say the same.
 */
export function LazyPlot(plot: Plot) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          // A transition: React renders the chart in slices and yields between them, so
          // drawing it is never one long task.
          startTransition(() => {
            setNear(true);
          });
          observer.disconnect();
        }
      },
      { rootMargin: LOAD_AHEAD },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  let drawing = <Placeholder />;
  if (near) {
    drawing =
      plot.kind === 'trend' ? (
        <SeverityTrendPlot data={plot.data} />
      ) : (
        <SitesPlot data={plot.data} />
      );
  }
  return (
    <div ref={box} className="h-64" aria-hidden="true">
      {drawing}
    </div>
  );
}
