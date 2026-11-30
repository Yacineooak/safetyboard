import { mayAttempt } from '@safetyboard/shared';
import { type ReactNode, Suspense } from 'react';

import { getCsrfToken, getCurrentUser } from '@/lib/server/current-user';

import { Brand } from './brand';
import { CommandPalette } from './command-palette';
import { MainNav, type NavItem, NavList } from './main-nav';
import { UserMenu, UserMenuSkeleton } from './user-menu';

/** The sections of the app. Sites and people are read by everyone, managed by admins. */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/', label: 'Dashboard' },
  { href: '/incidents', label: 'Incidents' },
  { href: '/actions', label: 'Actions' },
  { href: '/sites', label: 'Sites' },
  { href: '/people', label: 'People' },
];

async function SignedInUser() {
  const [user, csrfToken] = await Promise.all([getCurrentUser(), getCsrfToken()]);
  return (
    <div className="flex items-center gap-3">
      <CommandPalette canReport={mayAttempt(user.roles, 'incident:create')} />
      <UserMenu name={user.name} roles={user.roles} csrfToken={csrfToken} />
    </div>
  );
}

/**
 * The frame of every signed-in page: a skip link, the header with navigation and the user,
 * and the main landmark. The header renders at once; only the user part waits for the
 * session (it streams in behind its boundary).
 */
export function AppShell({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-surface px-4 py-2 text-sm font-medium shadow-md focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-border bg-surface/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 sm:px-6">
          <Brand />
          <Suspense fallback={<NavList items={NAV_ITEMS} />}>
            <MainNav items={NAV_ITEMS} />
          </Suspense>
          <div className="ml-auto">
            <Suspense fallback={<UserMenuSkeleton />}>
              <SignedInUser />
            </Suspense>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        {children}
      </main>
    </div>
  );
}
