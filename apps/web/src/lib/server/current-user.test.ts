// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sessionData, TEST_ENV, useTestEnv } from '@/test/cookie-jar';

import type { SessionData } from './session-data';

const currentSession = vi.hoisted(() => vi.fn<() => Promise<SessionData | undefined>>());
vi.mock('./session', () => ({ currentSession }));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ 'x-forwarded-for': '203.0.113.7' })),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));

beforeEach(() => {
  useTestEnv();
  currentSession.mockReset();
  vi.resetModules();
});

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
    currentSession.mockResolvedValue(sessionData());
    const calls: Request[] = [];
    vi.stubGlobal('fetch', (request: Request) => {
      calls.push(request);
      return Promise.resolve(Response.json({ items: [] }));
    });
    const { serverApi } = await import('./current-user');
    const api = await serverApi();
    await api.GET('/api/v1/kpis');
    vi.unstubAllGlobals();

    expect(calls[0]?.url).toBe(`${TEST_ENV.API_INTERNAL_URL}/api/v1/kpis`);
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer access-token-1');
    // The browser's address, for the API's per-IP limit.
    expect(calls[0]?.headers.get('x-forwarded-for')).toBe('203.0.113.7');
  });
});
