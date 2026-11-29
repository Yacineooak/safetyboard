import type { ApiSchemas } from '@safetyboard/shared';
import Link from 'next/link';

import { IncidentStatusBadge, SeverityBadge } from '@/components/ui/status-badges';
import { formatDate } from '@/lib/format';

type Incident = ApiSchemas['Incident'];

/**
 * The incidents of one page. A real table (headers, caption), scrolling sideways on small
 * screens; each reference is the link to the incident, so rows are reachable by keyboard.
 */
export function IncidentTable({
  incidents,
  siteName,
  memberName,
  caption,
}: {
  readonly incidents: readonly Incident[];
  readonly siteName: (id: string) => string;
  readonly memberName: (id: string | null) => string;
  readonly caption: string;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
      <table className="w-full min-w-[48rem] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-border bg-sunken text-xs tracking-wide text-text-muted uppercase">
          <tr>
            <th scope="col" className="px-4 py-3 font-semibold">
              Reference
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Title
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Severity
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Status
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Site
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Occurred
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Assigned to
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {incidents.map((incident) => (
            <tr key={incident.id} className="hover:bg-sunken/60">
              <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">
                <Link
                  href={`/incidents/${incident.id}`}
                  className="font-semibold text-accent-text underline-offset-2 hover:underline"
                >
                  {incident.reference}
                </Link>
              </td>
              <td className="max-w-80 truncate px-4 py-3" title={incident.title}>
                {incident.title}
              </td>
              <td className="px-4 py-3">
                <SeverityBadge severity={incident.severity} />
              </td>
              <td className="px-4 py-3">
                <IncidentStatusBadge status={incident.status} />
              </td>
              <td className="px-4 py-3 text-text-muted">{siteName(incident.site_id)}</td>
              <td className="px-4 py-3 whitespace-nowrap text-text-muted">
                <time dateTime={incident.occurred_at}>{formatDate(incident.occurred_at)}</time>
              </td>
              <td className="px-4 py-3 text-text-muted">{memberName(incident.assigned_to)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
