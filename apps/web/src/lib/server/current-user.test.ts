// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sessionData, TEST_ENV, useTestEnv } from '@/test/cookie-jar';

import type { SessionData } from './session-data';

const currentSession = vi.hoisted(() => vi.fn<() => Promise<SessionData | undefined>>());
vi.mock('./session', () => ({ currentSession }));
vi.mock('next/headers', () => ({
  // A browser-written address, then the one the load balancer appended.
  headers: () => Promise.resolve(new Headers({ 'x-forwarded-for': '198.51.100.9, 203.0.113.7' })),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));

beforeEach(() => {
  useTestEnv();
  delete process.env.TRUSTED_PROXY_HOPS;
  currentSession.mockReset();
  vi.resetModules();
});

async function apiCall(): Promise<Request | undefined> {
  currentSession.mockResolvedValue(sessionData());
  const calls: Request[] = [];
  vi.stubGlobal('fetch', (request: Request) => {
    calls.push(request);
    return Promise.resolve(Response.json({ items: [] }));
  });
  try {
    const { serverApi } = await import('./current-user');
    const api = await serverApi();
    await api.GET('/api/v1/kpis');
  } finally {
    vi.unstubAllGlobals();
  }
  return calls[0];
}

describe('the data access layer', () => {
  it('hands rendering the user, never the tokens', async () => {
    currentSession.mockResolvedValue(sessionData());
    const { getCsrfToken, getCurrentUser } = await import('./current-user');
    const user = await getCurrentUser();
    expect(user).toEqual(sessionData().user);
    expect(JSON.stringify(user)).not.toContain('token');
    expect(await getCsrfToken()).toBe('csrf-token-1');
  });

  it('sends a signed-out render to sign in', async () => {
    currentSession.mockResolvedValue(undefined);
    const { getCsrfToken, getCurrentUser, serverApi } = await import('./current-user');
    await expect(getCurrentUser()).rejects.toThrow('redirect:/login');
    await expect(getCsrfToken()).rejects.toThrow('redirect:/login');
    await expect(serverApi()).rejects.toThrow('redirect:/login');
  });

  it("calls the API directly with the session's bearer token", async () => {
    const call = await apiCall();
    expect(call?.url).toBe(`${TEST_ENV.API_INTERNAL_URL}/api/v1/kpis`);
    expect(call?.headers.get('authorization')).toBe('Bearer access-token-1');
    // With no trusted proxy in front, the browser wrote that header: nothing is passed on.
    expect(call?.headers.has('x-forwarded-for')).toBe(false);
  });

  it('passes on the address the trusted load balancer recorded, for the per-IP limit', async () => {
    process.env.TRUSTED_PROXY_HOPS = '1';
    const call = await apiCall();
    expect(call?.headers.get('x-forwarded-for')).toBe('203.0.113.7');
  });
});
