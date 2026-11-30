import type { ApiSchemas } from '@safetyboard/shared';

import { EmptyState } from '@/components/ui/empty-state';
import { formatDateTime } from '@/lib/format';
import { describeEntry } from '@/lib/timeline';

/** What happened to the incident, newest first, from the audit trail. */
export function IncidentTimeline({
  entries,
}: {
  readonly entries: readonly ApiSchemas['TimelineEntry'][];
}) {
  const newestFirst = [...entries].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <section
      aria-labelledby="timeline-heading"
      className="rounded-lg border border-border bg-surface p-5 shadow-sm"
    >
      <h2 id="timeline-heading" className="mb-4 text-base font-semibold">
        Timeline
      </h2>
      {newestFirst.length === 0 ? (
        <EmptyState title="No history yet" illustration="history">
          Changes to the incident are recorded here.
        </EmptyState>
      ) : (
        <ol className="relative flex flex-col gap-4 border-l border-border pl-5">
          {newestFirst.map((entry) => (
            <li key={entry.id} className="relative">
              <span
                aria-hidden="true"
                className="absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full border-2 border-surface bg-accent"
              />
              <p className="text-sm">
                <span className="font-medium">{entry.actor?.display_name ?? 'The system'}</span>{' '}
                {describeEntry(entry)}
              </p>
              <p className="text-xs text-text-muted">
                <time dateTime={entry.created_at}>{formatDateTime(entry.created_at)}</time>
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
