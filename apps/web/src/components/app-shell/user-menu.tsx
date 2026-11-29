import type { Role } from '@safetyboard/shared';
import Link from 'next/link';
import { Fragment } from 'react';

import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { CSRF_FIELD } from '@/lib/auth/constants';
import { ROLE_LABEL as ROLE_LABELS } from '@/lib/labels';

export { ROLE_LABELS };

/**
 * Who is signed in, and the way out. Signing out is a form POST carrying the CSRF token, so it
 * works without JavaScript and cannot be triggered by a link or an image on another site.
 */
export function UserMenu({
  name,
  roles,
  csrfToken,
}: {
  readonly name: string;
  readonly roles: readonly Role[];
  readonly csrfToken: string;
}) {
  return (
    <div className="flex items-center gap-3">
      {/*
        One link, named by what it shows: the name and roles, read out on phones too, where
        only the avatar is visible.
      */}
      <Link href="/settings" className="group flex min-w-0 items-center gap-3 rounded-md">
        <Avatar name={name} />
        <span className="sr-only sm:not-sr-only sm:flex sm:min-w-0 sm:flex-col">
          <span className="truncate text-sm font-medium group-hover:underline">{name}</span>{' '}
          <span className="flex gap-1">
            {roles.map((role, index) => (
              // The spaces keep the words apart in the link's name; flex layout drops them.
              <Fragment key={role}>
                {index > 0 ? ' ' : null}
                <Badge className="px-1.5 py-0 text-[0.6875rem]">{ROLE_LABELS[role]}</Badge>
              </Fragment>
            ))}
          </span>
        </span>
      </Link>
      <form action="/api/auth/logout" method="post">
        <input type="hidden" name={CSRF_FIELD} value={csrfToken} />
        <Button type="submit" variant="secondary" size="sm">
          Sign out
        </Button>
      </form>
    </div>
  );
}

export function UserMenuSkeleton() {
  return (
    <div className="flex items-center gap-3" aria-busy="true" aria-label="Loading your account">
      <Skeleton className="size-8 rounded-full" />
      <Skeleton className="hidden h-4 w-28 sm:block" />
      <Skeleton className="h-8 w-20" />
    </div>
  );
}
