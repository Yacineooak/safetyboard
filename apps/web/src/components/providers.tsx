'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { type ReactNode, useState } from 'react';

import { Toaster } from '@/components/ui/toaster';
import { ApiProblem } from '@/lib/problem';

import { LiveEvents } from './live/live-events';

/** Client queries retry network trouble and 5xx, never a 4xx the user must fix first. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiProblem && error.problem.status < 500) return false;
  return failureCount < 2;
}

/**
 * Client-side context for the signed-in app: the query cache (client data such as the actions
 * board), motion that follows the user's reduced-motion setting everywhere, the toast region
 * and the live event subscription.
 */
export function Providers({ children }: { readonly children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, retry: shouldRetry, refetchOnWindowFocus: true },
          mutations: { retry: false },
        },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        {children}
        <LiveEvents />
        <Toaster />
      </MotionConfig>
    </QueryClientProvider>
  );
}
