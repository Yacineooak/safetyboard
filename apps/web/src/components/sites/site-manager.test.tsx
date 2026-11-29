import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useToasts } from '@/stores/toast-store';
import { api, ok, problem, renderWithClient, resetHarness, router } from '@/test/client-harness';

import { SiteManager } from './site-manager';

vi.mock('@/lib/bff-client', async () => (await import('@/test/client-harness')).bffClientModule);
vi.mock('next/navigation', async () => (await import('@/test/client-harness')).navigationModule);

const SITE = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Riverside Warehouse',
  address: '12 Quay Road',
  created_at: '2026-10-01T09:00:00.000Z',
};

beforeEach(() => {
  resetHarness();
  useToasts.setState({ toasts: [] });
});

const lastToast = () => useToasts.getState().toasts.at(-1);

describe('SiteManager', () => {
  it('is read-only for everyone but admins', () => {
    renderWithClient(<SiteManager sites={[SITE]} canManage={false} />);
    expect(screen.getByText('Riverside Warehouse')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('adds a site, checking the name first', async () => {
    const user = userEvent.setup();
    api.POST.mockResolvedValue(ok({ ...SITE, name: 'Depot' }, 201));
    renderWithClient(<SiteManager sites={[]} canManage />);
    await user.click(screen.getByRole('button', { name: 'Add a site' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a site' });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByText('A name is required.')).toBeInTheDocument();

    await user.type(within(dialog).getByRole('textbox', { name: /Name/ }), 'Depot');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(lastToast()?.title).toBe('Added Depot');
    });
    expect(api.POST.mock.calls[0]?.[1]).toEqual({ body: { name: 'Depot', address: null } });
    expect(router.refresh).toHaveBeenCalled();
  });

  it('renames a site in place', async () => {
    const user = userEvent.setup();
    api.PATCH.mockResolvedValue(ok({ ...SITE, name: 'Riverside Depot' }));
    renderWithClient(<SiteManager sites={[SITE]} canManage />);
    await user.click(screen.getByRole('button', { name: 'Edit Riverside Warehouse' }));
    const name = within(screen.getByRole('dialog', { name: 'Edit site' })).getByRole('textbox', {
      name: /Name/,
    });
    await user.clear(name);
    await user.type(name, 'Riverside Depot');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(lastToast()?.title).toBe('Saved Riverside Depot');
    });
    expect(api.PATCH.mock.calls[0]?.[1]).toEqual({
      params: { path: { id: SITE.id } },
      body: { name: 'Riverside Depot', address: '12 Quay Road' },
    });
  });

  it('deletes only after confirming, and explains a refusal', async () => {
    const user = userEvent.setup();
    api.DELETE.mockResolvedValue(problem(409, 'The site has incidents and cannot be deleted.'));
    renderWithClient(<SiteManager sites={[SITE]} canManage />);
    await user.click(screen.getByRole('button', { name: 'Delete Riverside Warehouse' }));
    expect(api.DELETE).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole('dialog', { name: /Delete Riverside Warehouse/ })).getByRole(
        'button',
        { name: 'Delete site' },
      ),
    );
    await waitFor(() => {
      expect(lastToast()).toMatchObject({
        title: 'Could not delete the site',
        description: 'The site has incidents and cannot be deleted.',
      });
    });
  });
});
