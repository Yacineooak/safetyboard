'use client';

import { INCIDENT_STATUSES, SEVERITIES } from '@safetyboard/shared';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';

import { Field, Input, Select } from '@/components/ui/field';
import { Spinner } from '@/components/ui/progress';
import { OPEN } from '@/lib/incident-filters';
import { INCIDENT_STATUS, SEVERITY } from '@/lib/labels';

const SORT_LABELS = {
  '-created_at': 'Newest first',
  created_at: 'Oldest first',
  '-occurred_at': 'Most recent occurrence',
  '-updated_at': 'Recently updated',
  '-severity': 'Most severe first',
} as const;

/**
 * Filters for the incidents list. Every change replaces the URL (the saved view) and the
 * server renders the new list; typing in the search waits for a pause.
 */
export function IncidentFilterBar({
  sites,
}: {
  readonly sites: readonly { readonly id: string; readonly name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [q, setQ] = useState(params.get('q') ?? '');

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value === '') next.delete(key);
    else next.set(key, value);
    // A new view starts on its first page.
    next.delete('cursor');
    const search = next.toString();
    startTransition(() => {
      router.replace(search === '' ? pathname : `${pathname}?${search}`, { scroll: false });
    });
  };

  useEffect(() => {
    if (q.trim() === (params.get('q') ?? '')) return;
    const timer = setTimeout(() => {
      update('q', q.trim());
    }, 300);
    return () => {
      clearTimeout(timer);
    };
    // Only the typed text schedules a search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <form
      role="search"
      aria-label="Filter incidents"
      onSubmit={(event) => {
        event.preventDefault();
        update('q', q.trim());
      }}
      className="grid gap-3 rounded-lg border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr]"
      aria-busy={pending}
    >
      <Field label="Search">
        <Input
          type="search"
          value={q}
          placeholder="Title or reference"
          onChange={(event) => {
            setQ(event.target.value);
          }}
        />
      </Field>
      <Field label="Status">
        <Select
          value={params.get('status') ?? ''}
          onChange={(event) => {
            update('status', event.target.value);
          }}
        >
          <option value="">Any status</option>
          <option value={OPEN}>Open (not closed)</option>
          {INCIDENT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {INCIDENT_STATUS[status].label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Severity">
        <Select
          value={params.get('severity') ?? ''}
          onChange={(event) => {
            update('severity', event.target.value);
          }}
        >
          <option value="">Any severity</option>
          {SEVERITIES.map((severity) => (
            <option key={severity} value={severity}>
              {SEVERITY[severity].label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Site">
        <Select
          value={params.get('site_id') ?? ''}
          onChange={(event) => {
            update('site_id', event.target.value);
          }}
        >
          <option value="">All sites</option>
          {sites.map((site) => (
            <option key={site.id} value={site.id}>
              {site.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Sort">
        <Select
          value={params.get('sort') ?? '-created_at'}
          onChange={(event) => {
            update('sort', event.target.value === '-created_at' ? '' : event.target.value);
          }}
        >
          {Object.entries(SORT_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      {pending ? <Spinner label="Updating the list" className="sr-only" /> : null}
    </form>
  );
}
