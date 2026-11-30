import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IncidentTable } from '@/components/incidents/incident-table';
import { IncidentTimeline } from '@/components/incidents/incident-timeline';
import { shouldRetry } from '@/components/providers';
import { ApiProblem } from '@/lib/problem';
import { MAX_TOASTS, toast, useToasts } from '@/stores/toast-store';

import { ConfirmDialog, Dialog } from './dialog';
import { EmptyState } from './empty-state';
import { Field, Input } from './field';
import { ProgressBar, Spinner } from './progress';
import { ActionStatusBadge, IncidentStatusBadge, SeverityBadge } from './status-badges';
import { TOAST_MS, Toaster } from './toaster';

beforeEach(() => {
  useToasts.setState({ toasts: [] });
});

describe('Field', () => {
  it('labels its control and reads the hint and error with it', () => {
    render(
      <Field label="Title" hint="A few words." error="Too short." required>
        <Input />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: /Title/ });
    expect(input).toBeRequired();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('A few words. Too short.');
  });

  it('adds nothing when there is no hint or error', () => {
    render(
      <Field label="Name">
        <Input />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(input).not.toHaveAttribute('aria-describedby');
    expect(input).not.toHaveAttribute('aria-invalid');
  });
});

describe('Dialog', () => {
  it('is a labelled modal that closes on its backdrop', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    const { rerender } = render(
      <Dialog open onClose={onClose} title="Edit site" description="Rename it.">
        <p>Body</p>
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Edit site' });
    expect(dialog).toHaveAccessibleDescription('Rename it.');
    await user.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(
      <Dialog open={false} onClose={onClose} title="Edit site">
        <p>Body</p>
      </Dialog>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('confirms or cancels', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn<() => void>();
    const onCancel = vi.fn<() => void>();
    render(
      <ConfirmDialog
        open
        title="Delete?"
        description="Gone for good."
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('Toaster', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('announces toasts, errors as alerts, and dismisses them', async () => {
    const user = userEvent.setup();
    render(<Toaster />);
    act(() => {
      toast('success', 'Saved');
      toast('danger', 'Could not save', 'The API is unavailable.');
    });
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not saveThe API is unavailable.');
    await user.click(screen.getByRole('button', { name: 'Dismiss: Saved' }));
    expect(useToasts.getState().toasts.map((t) => t.title)).toEqual(['Could not save']);
  });

  it('expires toasts, errors last', () => {
    vi.useFakeTimers();
    render(<Toaster />);
    act(() => {
      toast('info', 'Heads up');
      toast('danger', 'Failed');
    });
    act(() => {
      vi.advanceTimersByTime(TOAST_MS.info);
    });
    expect(useToasts.getState().toasts.map((t) => t.title)).toEqual(['Failed']);
    act(() => {
      vi.advanceTimersByTime(TOAST_MS.danger);
    });
    expect(useToasts.getState().toasts).toEqual([]);
  });

  it('shows a bounded number of toasts', () => {
    for (let index = 0; index < MAX_TOASTS + 2; index += 1) toast('info', `Toast ${String(index)}`);
    expect(useToasts.getState().toasts).toHaveLength(MAX_TOASTS);
    expect(useToasts.getState().toasts[0]?.title).toBe('Toast 2');
  });
});

describe('small pieces', () => {
  it('carry meaning in text', () => {
    render(
      <>
        <SeverityBadge severity="critical" />
        <IncidentStatusBadge status="corrective_action" />
        <ActionStatusBadge status="open" overdue />
        <EmptyState title="Nothing here" action={<button type="button">Add one</button>}>
          Explanation.
        </EmptyState>
        <ProgressBar value={140} label="Upload" />
        <Spinner label="Saving" />
      </>,
    );
    expect(screen.getByText('Critical')).toBeInTheDocument();
    expect(screen.getByText('Corrective action')).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add one' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Upload' })).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
    expect(screen.getByRole('status')).toHaveTextContent('Saving');
  });

  it('draw an empty state illustration only as decoration', () => {
    const names = [
      'incidents',
      'search',
      'actions',
      'all-clear',
      'files',
      'history',
      'sites',
      'not-found',
    ] as const;
    const { container } = render(
      <>
        {names.map((name) => (
          <EmptyState key={name} title={`Empty ${name}`} illustration={name} />
        ))}
        <EmptyState title="Plain" />
      </>,
    );
    const drawings = [...container.querySelectorAll('svg[data-illustration]')];
    expect(drawings.map((svg) => svg.getAttribute('data-illustration'))).toEqual([...names]);
    for (const svg of drawings) {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      // Tokens only: no literal colors in the drawing.
      expect(svg.outerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|fill="(?!none)/i);
    }
    expect(screen.getByText('Plain').parentElement?.querySelector('svg')).toBeNull();
  });

  it('retry server trouble but never a request the user must fix', () => {
    const problem = (status: number) =>
      new ApiProblem({ type: 'x', title: 'x', status, request_id: 'r' });
    expect(shouldRetry(0, problem(503))).toBe(true);
    expect(shouldRetry(2, problem(503))).toBe(false);
    expect(shouldRetry(0, problem(404))).toBe(false);
    expect(shouldRetry(0, new TypeError('fetch failed'))).toBe(true);
  });
});

describe('IncidentTable', () => {
  it('is a captioned table whose references link to the incidents', () => {
    render(
      <IncidentTable
        caption="Incidents, 1 shown"
        incidents={[
          {
            id: '33333333-3333-4333-8333-333333333333',
            reference: 'INC-2026-0042',
            title: 'Pallet fell',
            description: 'x',
            severity: 'high',
            status: 'reported',
            site_id: 's',
            occurred_at: '2026-11-29T09:30:00.000Z',
            reported_by: 'r',
            assigned_to: null,
            version: 1,
            created_at: '2026-11-29T09:30:00.000Z',
            updated_at: '2026-11-29T09:30:00.000Z',
            closed_at: null,
          },
        ]}
        siteName={() => 'Riverside Warehouse'}
        memberName={() => 'Unassigned'}
      />,
    );
    expect(screen.getByRole('table', { name: 'Incidents, 1 shown' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(7);
    expect(screen.getByRole('link', { name: 'INC-2026-0042' })).toHaveAttribute(
      'href',
      '/incidents/33333333-3333-4333-8333-333333333333',
    );
  });
});

describe('IncidentTimeline', () => {
  it('lists the history newest first, with who did what', () => {
    render(
      <IncidentTimeline
        entries={[
          {
            id: '1',
            action: 'incident.created',
            entity_type: 'incident',
            entity_id: 'x',
            actor: { id: 'a', display_name: 'Mara Ilic' },
            changes: {},
            created_at: '2026-11-29T09:00:00.000Z',
          },
          {
            id: '2',
            action: 'incident.transitioned',
            entity_type: 'incident',
            entity_id: 'x',
            actor: null,
            changes: { status: { from: 'reported', to: 'investigating' } },
            created_at: '2026-11-29T10:00:00.000Z',
          },
        ]}
      />,
    );
    const items = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(items[0]).toContain('The system moved it to Investigating');
    expect(items[1]).toContain('Mara Ilic reported the incident');
  });

  it('says when there is no history', () => {
    render(<IncidentTimeline entries={[]} />);
    expect(screen.getByText('No history yet')).toBeInTheDocument();
  });
});
