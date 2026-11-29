import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ThemePicker } from '@/components/theme/theme-picker';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { CSRF_FIELD } from '@/lib/auth/constants';
import { ROLE_LABEL } from '@/lib/labels';
import { getCsrfToken, getCurrentUser } from '@/lib/server/current-user';

export const metadata: Metadata = { title: 'Settings' };

async function Account() {
  const [user, csrfToken] = await Promise.all([getCurrentUser(), getCsrfToken()]);
  return (
    <section
      aria-labelledby="account-heading"
      className="rounded-lg border border-border bg-surface p-5 shadow-sm"
    >
      <h2 id="account-heading" className="mb-4 text-base font-semibold">
        Account
      </h2>
      <dl className="grid gap-3 text-sm sm:grid-cols-[10rem_1fr]">
        <dt className="text-text-muted">Name</dt>
        <dd>{user.name}</dd>
        <dt className="text-text-muted">Email</dt>
        <dd>{user.email ?? 'Not shared'}</dd>
        <dt className="text-text-muted">Roles</dt>
        <dd>{user.roles.map((role) => ROLE_LABEL[role]).join(', ') || 'None'}</dd>
        <dt className="text-text-muted">Organization</dt>
        <dd className="font-mono text-xs">{user.tenantId}</dd>
      </dl>
      <p className="mt-4 text-sm text-text-muted">
        Your name, email and password are managed by your organization&apos;s sign-in (Keycloak).
      </p>
      <form action="/api/auth/logout" method="post" className="mt-4">
        <input type="hidden" name={CSRF_FIELD} value={csrfToken} />
        <Button type="submit" variant="secondary">
          Sign out
        </Button>
      </form>
    </section>
  );
}

export default function SettingsPage() {
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <section
        aria-labelledby="appearance-heading"
        className="rounded-lg border border-border bg-surface p-5 shadow-sm"
      >
        <h2 id="appearance-heading" className="mb-4 text-base font-semibold">
          Appearance
        </h2>
        <ThemePicker />
        <p className="mt-3 text-sm text-text-muted">
          Animations follow your system&apos;s reduced-motion setting.
        </p>
      </section>
      <Suspense fallback={<Skeleton className="h-56 w-full" />}>
        <Account />
      </Suspense>
    </div>
  );
}
