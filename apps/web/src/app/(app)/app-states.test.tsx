import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Providers } from '@/components/providers';
import { boardQuery, boardView } from '@/lib/action-views';
import { bffClient, bffUpload } from '@/lib/bff-client';
import { resetHarness } from '@/test/client-harness';

import SignedInError from './error';
import IncidentNotFound from './incidents/[id]/not-found';
import PageTransition from './template';

vi.mock('next/navigation', async () => (await import('@/test/client-harness')).navigationModule);

beforeEach(() => {
  resetHarness();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('error and not-found states', () => {
  it('lets the user retry a page that failed', async () => {
    const user = userEvent.setup();
    const reset = vi.fn<() => void>();
    render(
      <SignedInError
        error={Object.assign(new Error('boom'), { digest: 'abc123' })}
        reset={reset}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('This page could not be loaded');
    expect(screen.getByText('Reference: abc123')).toBeInTheDocument();
    expect(screen.queryByText('boom')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalled();
  });

  it("treats another organization's incident like a missing one", () => {
    render(<IncidentNotFound />);
    expect(screen.getByText('Incident not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to incidents' })).toHaveAttribute(
      'href',
      '/incidents',
    );
  });

  it('renders the page inside its transition', () => {
    render(
      <PageTransition>
        <p>Page</p>
      </PageTransition>,
    );
    expect(screen.getByText('Page')).toBeInTheDocument();
  });
});

describe('Providers', () => {
  it('renders the page with the toast region and a live subscription', () => {
    const opened: string[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        constructor(url: string) {
          opened.push(url);
        }
        addEventListener() {
          return undefined;
        }
        close() {
          return undefined;
        }
      },
    );
    render(
      <Providers>
        <p>Content</p>
      </Providers>,
    );
    expect(screen.getByText('Content')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Notifications' })).toBeInTheDocument();
    expect(opened).toEqual(['/api/v1/events']);
  });
});

describe('board views', () => {
  it('default to mine and query the API accordingly', () => {
    expect(boardView(undefined)).toBe('mine');
    expect(boardView('overdue')).toBe('overdue');
    expect(boardView(['all'])).toBe('mine');
    expect(boardQuery('mine')).toEqual({ limit: 100, sort: 'due_date', mine: 'true' });
    expect(boardQuery('overdue')).toEqual({ limit: 100, sort: 'due_date', overdue: 'true' });
    expect(boardQuery('all')).toEqual({ limit: 100, sort: 'due_date' });
  });
});

describe('the browser BFF client', () => {
  it('calls the API paths on this origin, once configured', async () => {
    const seen: Request[] = [];
    vi.stubGlobal('fetch', (request: Request) => {
      seen.push(request);
      return Promise.resolve(Response.json({ sub: 's' }));
    });
    const client = bffClient();
    expect(bffClient()).toBe(client);
    await client.GET('/api/v1/me');
    expect(seen[0]?.url).toBe(`${window.location.origin}/api/v1/me`);
  });

  it('uploads with the CSRF token from its cookie', async () => {
    const calls: [string, RequestInit][] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return Promise.resolve(new Response(null, { status: 201 }));
    });
    const cookie = vi.spyOn(document, 'cookie', 'get').mockReturnValue('__Host-sb-csrf=token-1');
    const form = new FormData();
    await bffUpload('/api/v1/incidents/x/attachments', form);
    expect(calls[0]?.[1]).toMatchObject({
      method: 'POST',
      body: form,
      headers: { 'x-csrf-token': 'token-1' },
    });
    cookie.mockReturnValue('');
    await bffUpload('/api/v1/incidents/x/attachments', form);
    expect(calls[1]?.[1].headers).toEqual({});
  });
});
