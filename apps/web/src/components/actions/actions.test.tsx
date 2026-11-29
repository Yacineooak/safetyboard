import type { ApiSchemas } from '@safetyboard/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useToasts } from '@/stores/toast-store';
import { api, ok, problem, renderWithClient, resetHarness, router } from '@/test/client-harness';

import { ActionBoard, withStatus } from './action-board';
import { ActionControls, availableMoves } from './action-controls';
import { AddActionButton } from './add-action-button';
import { IncidentActions } from './incident-actions';

vi.mock('@/lib/bff-client', async () => (await import('@/test/client-harness')).bffClientModule);
vi.mock('next/navigation', async () => (await import('@/test/client-harness')).navigationModule);

const ME = '66666666-6666-4666-8666-666666666666';
const INCIDENT = '77777777-7777-4777-8777-777777777777';

function action(
  overrides: Partial<ApiSchemas['CorrectiveAction']> = {},
): ApiSchemas['CorrectiveAction'] {
  return {
    id: '88888888-8888-4888-8888-888888888888',
    incident_id: INCIDENT,
    title: 'Re-strap the rack',
    description: null,
    owner_id: ME,
    due_date: '2026-12-01',
    status: 'open',
    overdue: false,
    version: 2,
    created_at: '2026-11-29T10:00:00.000Z',
    completed_at: null,
    ...overrides,
  };
}

beforeEach(() => {
  resetHarness();
  useToasts.setState({ toasts: [] });
});

const lastToast = () => useToasts.getState().toasts.at(-1);

describe('availableMoves', () => {
  const manager = { manage: true, complete: true };
  const owner = { manage: false, complete: true };
  const reader = { manage: false, complete: false };

  it('follows the shared workflow, limited by rights', () => {
    expect(availableMoves('open', manager, false)).toEqual(['in_progress', 'done', 'cancelled']);
    expect(availableMoves('in_progress', manager, false)).toEqual(['open', 'done', 'cancelled']);
    expect(availableMoves('open', owner, false)).toEqual(['done']);
    expect(availableMoves('open', reader, false)).toEqual([]);
  });

  it('offers nothing for finished actions or a closed incident', () => {
    expect(availableMoves('done', manager, false)).toEqual([]);
    expect(availableMoves('cancelled', manager, false)).toEqual([]);
    expect(availableMoves('open', manager, true)).toEqual([]);
  });
});

describe('ActionControls', () => {
  it('names each button with its action, and asks before cancelling', async () => {
    const user = userEvent.setup();
    const onMove = vi.fn<(to: string) => void>();
    renderWithClient(
      <ActionControls
        title="Re-strap the rack"
        status="open"
        can={{ manage: true, complete: true }}
        frozen={false}
        pending={false}
        onMove={onMove}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Start: Re-strap the rack' }));
    expect(onMove).toHaveBeenLastCalledWith('in_progress');

    await user.click(screen.getByRole('button', { name: 'Cancel action: Re-strap the rack' }));
    expect(onMove).toHaveBeenCalledTimes(1);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel action' }),
    );
    expect(onMove).toHaveBeenLastCalledWith('cancelled');
  });
});

describe('IncidentActions', () => {
  const rows = [
    { action: action(), ownerName: 'Lukas Brandt', can: { manage: true, complete: true } },
  ];

  it('shows the new status at once, then keeps it when the API agrees', async () => {
    const user = userEvent.setup();
    api.POST.mockResolvedValue(ok(action({ status: 'done', version: 3 })));
    renderWithClient(<IncidentActions rows={rows} frozen={false} />);
    await user.click(screen.getByRole('button', { name: 'Mark done: Re-strap the rack' }));

    expect(screen.getByText('Done')).toBeInTheDocument();
    await waitFor(() => {
      expect(lastToast()?.title).toBe('Action done');
    });
    expect(api.POST.mock.calls[0]).toEqual([
      '/api/v1/actions/{id}/complete',
      { params: { path: { id: rows[0]?.action.id } }, body: { version: 2 } },
    ]);
    expect(router.refresh).toHaveBeenCalled();
  });

  it('rolls the change back, with a toast, when the API refuses', async () => {
    const user = userEvent.setup();
    api.PATCH.mockResolvedValue(problem(403, 'Only managers can start actions.'));
    renderWithClient(<IncidentActions rows={rows} frozen={false} />);
    await user.click(screen.getByRole('button', { name: 'Start: Re-strap the rack' }));

    await waitFor(() => {
      expect(lastToast()).toMatchObject({
        tone: 'danger',
        title: 'Could not update the action; the change was undone',
        description: 'Only managers can start actions.',
      });
    });
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.queryByText('In progress')).not.toBeInTheDocument();
  });

  it('explains an empty list, differently once the incident is closed', () => {
    const { unmount } = renderWithClient(<IncidentActions rows={[]} frozen={false} />);
    expect(screen.getByText(/record what must change/)).toBeInTheDocument();
    unmount();
    renderWithClient(<IncidentActions rows={[]} frozen />);
    expect(screen.getByText(/closed without corrective actions/)).toBeInTheDocument();
  });
});

describe('AddActionButton', () => {
  it('adds an action with an owner and due date', async () => {
    const user = userEvent.setup();
    api.POST.mockResolvedValue(ok(action(), 201));
    renderWithClient(
      <AddActionButton incidentId={INCIDENT} members={[{ id: ME, name: 'Lukas Brandt' }]} />,
    );
    await user.click(screen.getByRole('button', { name: 'Add corrective action' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a corrective action' });
    // A week from today, as YYYY-MM-DD.
    expect(within(dialog).getByLabelText<HTMLInputElement>(/Due date/).value).toMatch(
      /^\d{4}-\d\d-\d\d$/,
    );

    await user.click(within(dialog).getByRole('button', { name: 'Add action' }));
    expect(within(dialog).getByText('A title is required.')).toBeInTheDocument();

    await user.type(within(dialog).getByRole('textbox', { name: /Title/ }), 'Re-strap the rack');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Owner' }), ME);
    await user.click(within(dialog).getByRole('button', { name: 'Add action' }));
    await waitFor(() => {
      expect(lastToast()?.title).toBe('Corrective action added');
    });
    const sent = api.POST.mock.calls[0]?.[1] as { params: unknown; body: { due_date: string } };
    expect(sent).toMatchObject({
      params: { path: { incidentId: INCIDENT } },
      body: { title: 'Re-strap the rack', owner_id: ME },
    });
    expect(sent.body.due_date).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
});

describe('ActionBoard', () => {
  const actor = { userId: ME, roles: ['manager' as const] };
  const incidents = {
    [INCIDENT]: { reference: 'INC-2026-0042', title: 'Pallet fell', closed: false },
  };

  it('sorts actions into status columns, linked to their incident', () => {
    renderWithClient(
      <ActionBoard
        view="all"
        initial={[
          action(),
          action({ id: '99999999-9999-4999-8999-999999999999', status: 'done', title: 'Done one' }),
        ]}
        incidents={incidents}
        owners={{ [ME]: 'Lukas Brandt' }}
        actor={actor}
      />,
    );
    const open = screen.getByRole('region', { name: /^Open/ });
    expect(within(open).getByText('Re-strap the rack')).toBeInTheDocument();
    expect(within(open).getByRole('link', { name: 'INC-2026-0042 · Pallet fell' })).toHaveAttribute(
      'href',
      `/incidents/${INCIDENT}`,
    );
    expect(
      within(screen.getByRole('region', { name: /^Done/ })).getByText('Done one'),
    ).toBeInTheDocument();
  });

  it('moves a card optimistically and puts it back when refused', async () => {
    const user = userEvent.setup();
    api.PATCH.mockResolvedValue(problem(409, 'The action changed since you read it.'));
    api.GET.mockResolvedValue(ok({ items: [action()] }));
    renderWithClient(
      <ActionBoard
        view="mine"
        initial={[action()]}
        incidents={incidents}
        owners={{}}
        actor={actor}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Start: Re-strap the rack' }));

    await waitFor(() => {
      expect(lastToast()?.title).toBe('Could not move the action; the change was undone');
    });
    expect(
      within(screen.getByRole('region', { name: /^Open/ })).getByText('Re-strap the rack'),
    ).toBeInTheDocument();
  });

  it('says so when a view is empty', () => {
    renderWithClient(
      <ActionBoard view="overdue" initial={[]} incidents={{}} owners={{}} actor={actor} />,
    );
    expect(screen.getByText('Nothing is overdue')).toBeInTheDocument();
  });

  it('clears the overdue flag of a finished action', () => {
    expect(withStatus([action({ overdue: true })], action().id, 'done')[0]).toMatchObject({
      status: 'done',
      overdue: false,
    });
    expect(withStatus([action({ overdue: true })], action().id, 'in_progress')[0]?.overdue).toBe(
      true,
    );
  });
});
