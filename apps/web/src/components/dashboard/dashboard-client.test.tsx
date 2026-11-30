import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { useLive } from '@/stores/live-store';

import { ActivityFeed, describeLiveEvent } from './activity-feed';
import { SeverityTrendChart, SitesChart } from './charts';
import { CountUp } from './count-up';
import { LazyPlot } from './lazy-plot';

const INCIDENT = '77777777-7777-4777-8777-777777777777';

/** jsdom has no IntersectionObserver: this one lets a test say when the element comes near. */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly observed: Element[] = [];
  disconnected = false;

  constructor(
    readonly callback: (entries: { isIntersecting: boolean }[]) => void,
    readonly options: { rootMargin?: string },
  ) {
    FakeIntersectionObserver.instances.push(this);
  }

  observe(element: Element) {
    this.observed.push(element);
  }

  disconnect() {
    this.disconnected = true;
  }

  enter() {
    this.callback([{ isIntersecting: true }]);
  }
}

beforeEach(() => {
  useLive.setState({ status: 'connecting', events: [] });
  FakeIntersectionObserver.instances = [];
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('describeLiveEvent', () => {
  it('says what happened, and to which incident', () => {
    expect(
      describeLiveEvent({
        type: 'incident.created',
        data: { incident_id: INCIDENT, reference: 'INC-2026-0042', severity: 'critical' },
      }),
    ).toEqual({ text: 'INC-2026-0042 reported (critical severity)', incidentId: INCIDENT });
    expect(
      describeLiveEvent({
        type: 'incident.updated',
        data: { reference: 'INC-2026-0042', status: 'corrective_action' },
      }).text,
    ).toBe('INC-2026-0042 is now corrective action');
    expect(
      describeLiveEvent({
        type: 'action.updated',
        data: { status: 'in_progress', incident_id: INCIDENT },
      }),
    ).toEqual({
      text: 'A corrective action is now in progress',
      incidentId: INCIDENT,
    });
  });

  it('copes with unexpected payloads', () => {
    expect(describeLiveEvent({ type: 'incident.created', data: {} }).text).toBe(
      'An incident reported',
    );
    expect(describeLiveEvent({ type: 'incident.updated', data: { status: 'deleted' } }).text).toBe(
      'An incident updated',
    );
    expect(describeLiveEvent({ type: 'action.updated', data: { status: 42 } }).text).toBe(
      'A corrective action changed',
    );
  });
});

describe('ActivityFeed', () => {
  it('invites a first event, and shows the connection state', () => {
    render(<ActivityFeed />);
    expect(screen.getByText(/Nothing yet/)).toBeInTheDocument();
    expect(screen.getByText('Connecting')).toBeInTheDocument();
  });

  it('announces new events politely, newest first, linked to the incident', () => {
    render(<ActivityFeed />);
    act(() => {
      useLive.getState().setStatus('live');
      useLive.getState().add({
        id: '1-0',
        type: 'incident.created',
        receivedAt: Date.parse('2026-11-29T10:00:00Z'),
        data: { incident_id: INCIDENT, reference: 'INC-1' },
      });
      useLive.getState().add({
        id: '2-0',
        type: 'incident.updated',
        receivedAt: Date.parse('2026-11-29T10:01:00Z'),
        data: { incident_id: INCIDENT, reference: 'INC-1', status: 'investigating' },
      });
      // A replayed duplicate is ignored.
      useLive.getState().add({ id: '2-0', type: 'incident.updated', receivedAt: 0, data: {} });
    });
    const list = screen.getByRole('list');
    expect(list).toHaveAttribute('aria-live', 'polite');
    const items = screen.getAllByRole('link');
    expect(items.map((item) => item.textContent)).toEqual([
      'INC-1 is now investigating',
      'INC-1 reported',
    ]);
    expect(items[0]).toHaveAttribute('href', `/incidents/${INCIDENT}`);
    expect(screen.getByText('Live')).toBeInTheDocument();
  });

  it('keeps only the latest twenty events', () => {
    act(() => {
      for (let index = 0; index < 25; index += 1) {
        useLive
          .getState()
          .add({ id: `${String(index)}-0`, type: 'action.updated', receivedAt: index, data: {} });
      }
    });
    expect(useLive.getState().events).toHaveLength(20);
    expect(useLive.getState().events[0]?.id).toBe('24-0');
  });
});

describe('charts', () => {
  it('describe themselves and offer their numbers as a table', () => {
    render(
      <>
        <SeverityTrendChart
          data={[{ week: '2026-11-23', low: 1, medium: 0, high: 2, critical: 0 }]}
        />
        <SitesChart data={[{ site: 'Riverside Warehouse', count: 3 }]} />
      </>,
    );
    expect(screen.getByText(/Incidents reported per week .* 3 in total\./)).toBeInTheDocument();
    const tables = screen.getAllByRole('table', { hidden: true });
    expect(tables[0]).toHaveTextContent('23 Nov 2026');
    expect(tables[1]).toHaveTextContent('Riverside Warehouse3');
  });
});

describe('LazyPlot', () => {
  const week = { week: '2026-11-23', low: 1, medium: 0, high: 2, critical: 0 };

  // The drawing module pulls in Recharts, whose first evaluation can block for seconds on a busy
  // machine. Load it once here, with its own budget, so the tests below time the component's
  // lazy loading rather than the module loader (its dynamic import then hits the module cache).
  beforeAll(async () => {
    await import('./chart-plots');
  }, 60_000);

  it('keeps the space with a placeholder until the chart comes near the viewport', () => {
    const { container } = render(<LazyPlot kind="trend" data={[week]} />);
    const box = container.firstElementChild;
    expect(box).toHaveClass('h-64');
    expect(box).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('.animate-pulse')).not.toBeNull();
    expect(container.querySelector('.recharts-responsive-container')).toBeNull();
    const [observer] = FakeIntersectionObserver.instances;
    expect(observer?.observed).toEqual([box]);
    expect(observer?.options.rootMargin).toBe('0px');
  });

  it('loads the drawing once it is near, then stops watching', async () => {
    const { container } = render(
      <LazyPlot kind="sites" data={[{ site: 'Riverside Warehouse', count: 3 }]} />,
    );
    const [observer] = FakeIntersectionObserver.instances;
    // The drawing renders in a transition, after its code arrives: let both settle.
    await act(async () => {
      observer?.enter();
      await import('./chart-plots');
    });
    expect(observer?.disconnected).toBe(true);
    await waitFor(() => {
      expect(container.querySelector('.recharts-responsive-container')).not.toBeNull();
    });
  });

  it('stops watching when the page goes away', () => {
    const { unmount } = render(<LazyPlot kind="trend" data={[week]} />);
    unmount();
    expect(FakeIntersectionObserver.instances[0]?.disconnected).toBe(true);
  });
});

describe('CountUp', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the final number from the start', () => {
    render(<CountUp value={1_234} />);
    expect(screen.getByText('1,234')).toBeInTheDocument();
  });
});
