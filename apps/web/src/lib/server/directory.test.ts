// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const GET = vi.hoisted(() => vi.fn<(path: string, init?: unknown) => Promise<unknown>>());
vi.mock('./current-user', () => ({
  serverApi: () => Promise.resolve({ GET }),
  getCurrentUser: () =>
    Promise.resolve({ sub: 's', tenantId: 't', roles: ['manager'], name: 'Lukas Brandt' }),
}));
vi.mock('next/server', () => ({ connection: () => Promise.resolve() }));

const ok = (data: unknown) => ({ data, response: new Response(null, { status: 200 }) });
const site = (id: string, name: string) => ({
  id,
  name,
  address: null,
  created_at: '2026-10-01T00:00:00Z',
});

beforeEach(() => {
  GET.mockReset();
  vi.resetModules();
});

describe('the directory', () => {
  it("gives the shared rules the caller's users.id and roles", async () => {
    GET.mockResolvedValue(ok({ sub: 's', tenant_id: 't', roles: ['manager'], user_id: 'u-1' }));
    const { getActor } = await import('./directory');
    expect(await getActor()).toEqual({ userId: 'u-1', roles: ['manager'] });
  });

  it('leaves the id empty for an account without a profile (it may read, not write)', async () => {
    GET.mockResolvedValue(ok({ sub: 's', tenant_id: 't', roles: ['viewer'], user_id: null }));
    const { getActor } = await import('./directory');
    expect((await getActor()).userId).toBe('');
  });

  it('indexes members by id and names the missing', async () => {
    GET.mockResolvedValue(
      ok({ items: [{ id: 'u-1', display_name: 'Mara Ilic', role: 'reporter' }] }),
    );
    const { getMembers, nameOf } = await import('./directory');
    const members = await getMembers();
    expect(nameOf(members, 'u-1')).toBe('Mara Ilic');
    expect(nameOf(members, 'gone')).toBe('Former member');
    expect(nameOf(members, null)).toBe('Unassigned');
  });

  it('reads every page of sites', async () => {
    GET.mockResolvedValueOnce(
      ok({ items: [site('a', 'A')], next_cursor: 'c1' }),
    ).mockResolvedValueOnce(ok({ items: [site('b', 'B')], next_cursor: null }));
    const { getSites } = await import('./directory');
    expect((await getSites()).map((s) => s.name)).toEqual(['A', 'B']);
    expect(GET.mock.calls[1]?.[1]).toEqual({
      params: { query: { limit: 100, sort: 'name', cursor: 'c1' } },
    });
  });
});

describe('the dashboard trend', () => {
  it('reads the last twelve weeks of incidents and groups them', async () => {
    GET.mockImplementation((path) =>
      Promise.resolve(
        path === '/api/v1/sites'
          ? ok({ items: [site('s1', 'Riverside')], next_cursor: null })
          : ok({
              items: [{ occurred_at: new Date().toISOString(), severity: 'high', site_id: 's1' }],
              next_cursor: null,
            }),
      ),
    );
    const { loadTrend } = await import('./trend');
    const trend = await loadTrend();
    expect(trend.total).toBe(1);
    expect(trend.weeks).toHaveLength(12);
    expect(trend.weeks.at(-1)?.high).toBe(1);
    expect(trend.sites).toEqual([{ site: 'Riverside', count: 1 }]);
    const query = (
      GET.mock.calls.find(([path]) => path === '/api/v1/incidents')?.[1] as {
        params: { query: Record<string, unknown> };
      }
    ).params.query;
    expect(query).toMatchObject({ limit: 100, sort: 'occurred_at' });
    // A Monday at midnight UTC: the start of the twelve-week window.
    expect(String(query.occurred_after)).toMatch(/T00:00:00\.000Z$/);
  });
});
