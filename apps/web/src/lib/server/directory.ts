import 'server-only';

import type { Actor, ApiSchemas } from '@safetyboard/shared';
import { cache } from 'react';

import { unwrap } from '../problem';
import { getCurrentUser, serverApi } from './current-user';

export type Site = ApiSchemas['Site'];
export type Member = ApiSchemas['UserSummary'];

/** Sites are few per tenant; the pickers list them all, up to this many. */
const MAX_SITES = 500;

/**
 * The caller as the shared resource rules see them: their `users.id` (from `GET /me`) and
 * roles. `userId` is empty for a signed-in account without a profile in the tenant, which
 * may read but not write.
 */
export const getActor = cache(async (): Promise<Actor> => {
  const [user, api] = await Promise.all([getCurrentUser(), serverApi()]);
  const me = unwrap(await api.GET('/api/v1/me'));
  return { userId: me.user_id ?? '', roles: user.roles };
});

/** Every member of the tenant (names and roles, no emails), by id. */
export const getMembers = cache(async (): Promise<ReadonlyMap<string, Member>> => {
  const api = await serverApi();
  const { items } = unwrap(await api.GET('/api/v1/users'));
  return new Map(items.map((member) => [member.id, member]));
});

/** Every site of the tenant, by name. */
export const getSites = cache(async (): Promise<readonly Site[]> => {
  const api = await serverApi();
  const sites: Site[] = [];
  let cursor: string | undefined;
  do {
    const page = unwrap(
      await api.GET('/api/v1/sites', {
        params: {
          query: { limit: 100, sort: 'name', ...(cursor === undefined ? {} : { cursor }) },
        },
      }),
    );
    sites.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor !== undefined && sites.length < MAX_SITES);
  return sites;
});

export function nameOf(
  members: ReadonlyMap<string, Member>,
  id: string | null | undefined,
): string {
  if (id === null || id === undefined) return 'Unassigned';
  return members.get(id)?.display_name ?? 'Former member';
}
