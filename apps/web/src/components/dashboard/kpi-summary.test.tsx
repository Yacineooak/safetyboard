import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { formatDuration, KpiSummary, KpiSummarySkeleton } from './kpi-summary';

const GET = vi.hoisted(() => vi.fn<(path: string) => Promise<unknown>>());
vi.mock('@/lib/server/current-user', () => ({ serverApi: () => Promise.resolve({ GET }) }));

const day = (overrides: Record<string, unknown> = {}) => ({
  day: '2026-11-29',
  open_incidents: 7,
  overdue_actions: 2,
  mean_hours_to_close: 30.25,
  severity_counts: { low: 1, medium: 3, high: 2, critical: 1 },
  ...overrides,
});

beforeEach(() => {
  GET.mockReset();
});

async function renderSummary() {
  render(await KpiSummary());
}

describe('KpiSummary', () => {
  it("shows the latest day's figures from the API", async () => {
    GET.mockResolvedValue({ data: { items: [day({ open_incidents: 3 }), day()] } });
    await renderSummary();
    expect(GET).toHaveBeenCalledWith('/api/v1/kpis');
    const value = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
    expect(value('Open incidents')).toBe('7');
    expect(value('Overdue actions')).toBe('2');
    expect(value('Mean time to close')).toBe('30.3 h');
  });

  it('says when there are no figures yet', async () => {
    GET.mockResolvedValue({ data: { items: [] } });
    await renderSummary();
    expect(screen.getByRole('status')).toHaveTextContent('No figures yet');
  });

  it('says when the API cannot be reached, or answers with an error', async () => {
    GET.mockRejectedValue(new TypeError('fetch failed'));
    await renderSummary();
    expect(screen.getByRole('status')).toHaveTextContent('The figures are unavailable right now');

    GET.mockResolvedValue({ error: { status: 503 } });
    await renderSummary();
    expect(screen.getAllByRole('status')).toHaveLength(2);
  });

  it('marks its placeholder as busy', () => {
    render(<KpiSummarySkeleton />);
    expect(screen.getByLabelText('Loading the figures')).toHaveAttribute('aria-busy', 'true');
  });
});

describe('formatDuration', () => {
  it('uses hours under two days and days after', () => {
    expect(formatDuration(null)).toBe('No closures');
    expect(formatDuration(6.54)).toBe('6.5 h');
    expect(formatDuration(47.9)).toBe('47.9 h');
    expect(formatDuration(72)).toBe('3 d');
  });
});
