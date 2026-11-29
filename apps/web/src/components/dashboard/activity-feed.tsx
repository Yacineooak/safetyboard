'use client';

import { INCIDENT_STATUSES, SEVERITIES } from '@safetyboard/shared';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import Link from 'next/link';

import { cx } from '@/lib/cx';
import { ACTION_STATUS, INCIDENT_STATUS, SEVERITY } from '@/lib/labels';
import { type LiveEvent, type LiveStatus, useLive } from '@/stores/live-store';

const TIME = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** One live event as a sentence, and the incident it is about. */
export function describeLiveEvent(event: Pick<LiveEvent, 'type' | 'data'>): {
  readonly text: string;
  readonly incidentId: string | undefined;
} {
  const reference = text(event.data.reference) ?? 'An incident';
  const incidentId = text(event.data.incident_id);
  const status = text(event.data.status);
  switch (event.type) {
    case 'incident.created': {
      const severity = SEVERITIES.find((value) => value === event.data.severity);
      return {
        text: `${reference} reported${severity === undefined ? '' : ` (${SEVERITY[severity].label.toLowerCase()} severity)`}`,
        incidentId,
      };
    }
    case 'incident.updated': {
      const known = INCIDENT_STATUSES.find((value) => value === status);
      return {
        text:
          known === undefined
            ? `${reference} updated`
            : `${reference} is now ${INCIDENT_STATUS[known].label.toLowerCase()}`,
        incidentId,
      };
    }
    case 'action.updated': {
      const label =
        status !== undefined && status in ACTION_STATUS
          ? ACTION_STATUS[status as keyof typeof ACTION_STATUS].label.toLowerCase()
          : undefined;
      return {
        text:
          label === undefined
            ? 'A corrective action changed'
            : `A corrective action is now ${label}`,
        incidentId,
      };
    }
  }
}

const STATUS_TEXT: Record<LiveStatus, string> = {
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};

/** What changed in the organization since this page was opened, as it happens. */
export function ActivityFeed() {
  const events = useLive((state) => state.events);
  const status = useLive((state) => state.status);
  const reduced = useReducedMotion() ?? false;
  return (
    <section
      aria-labelledby="activity-heading"
      className="flex h-full flex-col rounded-lg border border-border bg-surface p-5 shadow-sm"
    >
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 id="activity-heading" className="text-base font-semibold">
          Live activity
        </h2>
        <span className="inline-flex items-center gap-1.5 text-xs text-text-muted">
          <span
            aria-hidden="true"
            className={cx(
              'size-2 rounded-full',
              status === 'live' ? 'bg-success' : status === 'offline' ? 'bg-danger' : 'bg-warning',
            )}
          />
          {STATUS_TEXT[status]}
        </span>
      </header>
      {/* Polite: new activity is announced without interrupting. */}
      <ol aria-live="polite" aria-relevant="additions" className="flex flex-col gap-2">
        <AnimatePresence initial={false}>
          {events.map((event) => {
            const described = describeLiveEvent(event);
            return (
              <motion.li
                key={event.id}
                layout
                // Under reduced motion new activity appears without a fade (see template.tsx).
                initial={reduced ? false : { opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex items-start justify-between gap-3 rounded-md bg-sunken/60 px-3 py-2 text-sm"
              >
                {described.incidentId === undefined ? (
                  <span>{described.text}</span>
                ) : (
                  <Link href={`/incidents/${described.incidentId}`} className="hover:underline">
                    {described.text}
                  </Link>
                )}
                <time
                  dateTime={new Date(event.receivedAt).toISOString()}
                  className="shrink-0 text-xs text-text-muted"
                >
                  {TIME.format(event.receivedAt)}
                </time>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ol>
      {events.length === 0 ? (
        <p className="text-sm text-text-muted">
          Nothing yet. Reports, status changes and corrective actions in your organization appear
          here as they happen.
        </p>
      ) : null}
    </section>
  );
}
