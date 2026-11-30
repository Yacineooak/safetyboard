import type { Metadata } from 'next';
import { Suspense } from 'react';

import { BrandMark } from '@/components/app-shell/brand';
import { Skeleton } from '@/components/ui/skeleton';
import { signInError } from '@/lib/auth/constants';
import { safeReturnTo } from '@/lib/auth/return-to';

import { SignInHero } from './sign-in-hero';
import { SignInPanel } from './sign-in-panel';

export const metadata: Metadata = { title: 'Sign in' };

async function SignIn({
  searchParams,
}: {
  readonly searchParams: PageProps<'/login'>['searchParams'];
}) {
  const params = await searchParams;
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  return (
    <SignInPanel
      error={signInError(first(params.error))}
      returnTo={safeReturnTo(first(params.returnTo))}
    />
  );
}

export default function LoginPage({ searchParams }: PageProps<'/login'>) {
  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <SignInHero />
      <div className="flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex flex-col items-center gap-3 text-center">
            <BrandMark className="size-12" />
            <h1 className="text-2xl font-semibold tracking-tight">Sign in to SafetyBoard</h1>
            <p className="text-sm text-text-muted">
              Report safety incidents, assign corrective actions and track them to closure across
              every site in your organization.
            </p>
          </div>
          <div className="rounded-lg border border-border bg-surface p-6 shadow-sm">
            <Suspense fallback={<Skeleton className="h-10 w-full" />}>
              <SignIn searchParams={searchParams} />
            </Suspense>
          </div>
          <p className="mt-6 text-center text-xs text-text-muted">
            A reference implementation with synthetic data. The demo accounts and their demo-only
            password are listed in the README.
          </p>
        </div>
      </div>
    </main>
  );
}
