import { mayAttempt, type Role, ROLES } from '@safetyboard/shared';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ROLE_LABEL } from '@/lib/labels';
import { getCurrentUser } from '@/lib/server/current-user';
import { getMembers } from '@/lib/server/directory';

export const metadata: Metadata = { title: 'People' };

const ROLE_HELP: Record<Role, string> = {
  admin: 'Everything, including sites, reopening incidents and people.',
  manager: 'Manages incidents and corrective actions, exports.',
  reporter: 'Reports incidents and edits their own while they are new.',
  viewer: 'Reads everything, changes nothing.',
};

async function People() {
  const [user, members] = await Promise.all([getCurrentUser(), getMembers()]);
  const sorted = [...members.values()].sort(
    (a, b) =>
      ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.display_name.localeCompare(b.display_name),
  );
  return (
    <div className="flex flex-col gap-6">
      {mayAttempt(user.roles, 'user:manage') ? (
        <p className="rounded-md border border-border bg-surface px-4 py-3 text-sm text-text-muted">
          Accounts and roles are managed in the identity provider (Keycloak), so they stay the same
          in every application your organization uses.
        </p>
      ) : null}
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface shadow-sm">
        {sorted.map((member) => (
          <li key={member.id} className="flex items-center gap-3 px-4 py-3">
            <Avatar name={member.display_name} />
            <span className="flex-1 font-medium">{member.display_name}</span>
            <Badge tone={member.role === 'admin' ? 'accent' : 'neutral'}>
              {ROLE_LABEL[member.role]}
            </Badge>
          </li>
        ))}
      </ul>
      <section aria-labelledby="roles-heading">
        <h2 id="roles-heading" className="mb-2 text-base font-semibold">
          What each role can do
        </h2>
        <dl className="grid gap-3 sm:grid-cols-2">
          {ROLES.map((role) => (
            <div key={role} className="rounded-md border border-border bg-surface px-4 py-3">
              <dt className="text-sm font-semibold">{ROLE_LABEL[role]}</dt>
              <dd className="text-sm text-text-muted">{ROLE_HELP[role]}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

export default function PeoplePage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">People</h1>
        <p className="mt-1 text-sm text-text-muted">
          Everyone in your organization, and their role.
        </p>
      </div>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <People />
      </Suspense>
    </div>
  );
}
