import type { Role } from '@safetyboard/shared';
import Link from 'next/link';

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
      <Link
        href="/settings"
        className="flex items-center gap-3 rounded-md"
        aria-label={`${name}: settings`}
      >
        <Avatar name={name} />
      </Link>
      <div className="hidden min-w-0 flex-col sm:flex">
        <Link href="/settings" className="truncate text-sm font-medium hover:underline">
          {name}
        </Link>
        <span className="flex gap-1">
          {roles.map((role) => (
            <Badge key={role} className="px-1.5 py-0 text-[0.6875rem]">
              {ROLE_LABELS[role]}
            </Badge>
          ))}
        </span>
      </div>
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
