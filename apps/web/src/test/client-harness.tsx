import type { ProblemDetails } from '@safetyboard/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { vi } from 'vitest';

/**
 * Stand-ins for client components' outside world: the BFF client (each verb a mock that
 * returns openapi-fetch's `{ data | error, response }`) and Next's router. Test files hand them
 * to `vi.mock` through dynamic imports of this module.
 */
type Result = Promise<{ data?: unknown; error?: unknown; response: Response }>;
type Verb = (path: string, init?: unknown) => Result;

export const api = {
  GET: vi.fn<Verb>(),
  POST: vi.fn<Verb>(),
  PATCH: vi.fn<Verb>(),
  DELETE: vi.fn<Verb>(),
};
export const upload = vi.fn<(path: string, form: FormData) => Promise<Response>>();

export const router = {
  push: vi.fn<(href: string) => void>(),
  replace: vi.fn<(href: string, options?: unknown) => void>(),
  refresh: vi.fn<() => void>(),
};
export const location = { pathname: '/incidents', search: '' };

export const bffClientModule = {
  bffClient: () => api,
  bffUpload: (path: string, form: FormData) => upload(path, form),
};

export const navigationModule = {
  useRouter: () => router,
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams(location.search),
};

export function ok(data: unknown, status = 200): Awaited<Result> {
  return { data, response: new Response(null, { status }) };
}

export function problem(
  status: number,
  detail: string,
  extra: Partial<ProblemDetails> = {},
): Awaited<Result> {
  return {
    error: {
      type: 'https://example.test/problems.md#x',
      title: 'Failed',
      status,
      detail,
      request_id: 'req-test',
      ...extra,
    },
    response: new Response(null, { status }),
  };
}

export function resetHarness(): void {
  for (const verb of Object.values(api)) verb.mockReset();
  upload.mockReset();
  for (const fn of Object.values(router)) fn.mockReset();
  location.pathname = '/incidents';
  location.search = '';
}

/** Renders with a fresh query cache (no retries, so failures surface at once). */
export function renderWithClient(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    queryClient,
    ...render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>),
  };
}
