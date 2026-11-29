import 'server-only';

import type { ApiSchemas } from '@safetyboard/shared';
import { connection } from 'next/server';

import { incidentsBySite, severityByWeek, trendStart } from '../dashboard';
import { unwrap } from '../problem';
import { serverApi } from './current-user';
import { getSites } from './directory';

/** The trend reads incidents a page at a time, up to this many (ample for one tenant's 12 weeks). */
const MAX_TREND_INCIDENTS = 1_000;

/**
 * The dashboard's charts: the incidents that occurred in the last twelve weeks, per week and
 * severity, and per site. Read through the API like everything else, so row-level security
 * scopes them to the caller's tenant.
 */
export async function loadTrend() {
  await connection();
  const now = Date.now();
  const [api, sites] = await Promise.all([serverApi(), getSites()]);
  const incidents: ApiSchemas['Incident'][] = [];
  let cursor: string | undefined;
  do {
    const page = unwrap(
      await api.GET('/api/v1/incidents', {
        params: {
          query: {
            limit: 100,
            sort: 'occurred_at',
            occurred_after: trendStart(now),
            ...(cursor === undefined ? {} : { cursor }),
          },
        },
      }),
    );
    incidents.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor !== undefined && incidents.length < MAX_TREND_INCIDENTS);
  return {
    weeks: severityByWeek(incidents, now),
    sites: incidentsBySite(incidents, sites),
    total: incidents.length,
  };
}
