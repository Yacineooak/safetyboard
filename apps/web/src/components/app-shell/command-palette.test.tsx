import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api, ok, resetHarness, router } from '@/test/client-harness';

import { CommandPalette } from './command-palette';
import { type Command, filterCommands, SEARCH_DELAY_MS } from './palette-dialog';

vi.mock('next/navigation', async () => (await import('@/test/client-harness')).navigationModule);
vi.mock('@/lib/bff-client', async () => (await import('@/test/client-harness')).bffClientModule);

beforeEach(() => {
  resetHarness();
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
});

afterEach(() => {
  vi.useRealTimers();
});

/** The dialog loads on first use, so it arrives a moment after the shortcut. */
async function openWithShortcut() {
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  const dialog = await screen.findByRole('dialog', { name: 'Search and commands' });
  await waitFor(() => {
    expect(dialog).toHaveAttribute('open');
  });
  return dialog;
}

const input = () => screen.getByRole('combobox', { name: 'Search incidents or type a command' });
const options = () => screen.getAllByRole('option').map((option) => option.textContent);

describe('filterCommands', () => {
  const commands: Command[] = [
    { id: 'a', group: 'Go to', label: 'Dashboard', keywords: 'home kpis', run: vi.fn() },
    { id: 'b', group: 'Go to', label: 'Incidents', detail: 'INC-2026-0042', run: vi.fn() },
  ];

  it('keeps everything for an empty query, and matches every word anywhere', () => {
    expect(filterCommands(commands, '  ')).toHaveLength(2);
    expect(filterCommands(commands, 'HOME dash').map((command) => command.id)).toEqual(['a']);
    expect(filterCommands(commands, 'inc-2026').map((command) => command.id)).toEqual(['b']);
    expect(filterCommands(commands, 'nothing')).toEqual([]);
  });
});

describe('CommandPalette', () => {
  it('loads the dialog only when asked for, from the header button', async () => {
    render(<CommandPalette canReport />);
    const button = screen.getByRole('button', { name: 'Search or jump to…' });
    expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+K Meta+K');
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();

    fireEvent.pointerEnter(button);
    fireEvent.focus(button);
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();

    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Search and commands' });
    await waitFor(() => {
      expect(dialog).toHaveAttribute('open');
    });
  });

  it('advertises Ctrl+K only once the shortcut works, not in the server-rendered HTML', async () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<CommandPalette canReport />);
    document.body.append(container);
    const serverButton = within(container).getByRole('button', { name: 'Search or jump to…' });
    // Before hydration the key does nothing, so nothing may promise it.
    expect(serverButton).not.toHaveAttribute('aria-keyshortcuts');

    const recoverable = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, <CommandPalette canReport />, {
        onRecoverableError: recoverable,
      });
      await Promise.resolve();
    });

    // Same element, kept by hydration (no mismatch), now with the live shortcut.
    expect(recoverable).not.toHaveBeenCalled();
    expect(within(container).getByRole('button', { name: 'Search or jump to…' })).toBe(
      serverButton,
    );
    expect(serverButton).toHaveAttribute('aria-keyshortcuts', 'Control+K Meta+K');

    act(() => {
      root?.unmount();
    });
    container.remove();
  });

  it('opens with Ctrl+K, and lists places and actions by group', async () => {
    render(<CommandPalette canReport />);
    const dialog = await openWithShortcut();
    expect(within(dialog).getByRole('group', { name: 'Go to' })).toBeInTheDocument();
    expect(within(dialog).getByRole('group', { name: 'Create' })).toBeInTheDocument();
    expect(options()).toContain('Report an incident');
    expect(input()).toHaveAttribute('aria-expanded', 'true');
  });

  it('offers to report an incident only to roles that may', async () => {
    render(<CommandPalette canReport={false} />);
    await openWithShortcut();
    expect(options()).not.toContain('Report an incident');
    expect(screen.queryByRole('group', { name: 'Create' })).toBeNull();
  });

  it('filters as you type, moves with the arrow keys and opens with Enter', async () => {
    render(<CommandPalette canReport />);
    await openWithShortcut();
    fireEvent.change(input(), { target: { value: 'actions' } });
    expect(options()).toEqual(['Corrective actions']);
    expect(screen.getByText('1 result')).toBeInTheDocument();

    fireEvent.change(input(), { target: { value: '' } });
    const first = screen.getAllByRole('option')[0];
    expect(first).toHaveAttribute('aria-selected', 'true');
    expect(input()).toHaveAttribute('aria-activedescendant', first?.id);
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    // Wraps around to the last one.
    expect(screen.getAllByRole('option').at(-1)).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input(), { key: 'End' });
    expect(screen.getAllByRole('option').at(-1)).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input(), { key: 'Home' });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(router.push).toHaveBeenCalledWith('/');
    expect(screen.getByRole('dialog', { hidden: true })).not.toHaveAttribute('open');
  });

  it('finds incidents through the BFF once typing pauses, and opens one', async () => {
    api.GET.mockResolvedValue(
      ok({
        items: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            reference: 'INC-2026-0042',
            title: 'Forklift clipped a racking leg',
            status: 'investigating',
          },
        ],
      }),
    );
    render(<CommandPalette canReport />);
    await openWithShortcut();
    vi.useFakeTimers();
    fireEvent.change(input(), { target: { value: 'fork' } });
    expect(api.GET).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);
    });
    expect(api.GET).toHaveBeenCalledWith(
      '/api/v1/incidents',
      expect.objectContaining({ params: { query: { q: 'fork', limit: 5 } } }),
    );
    const hit = screen.getByRole('option', { name: /Forklift clipped a racking leg/ });
    expect(hit).toHaveTextContent('INC-2026-0042 · Investigating');
    expect(screen.getByRole('group', { name: 'Incidents' })).toBeInTheDocument();
    fireEvent.click(hit);
    expect(router.push).toHaveBeenCalledWith('/incidents/11111111-1111-4111-8111-111111111111');
  });

  it('switches the theme, and says when nothing matches', async () => {
    render(<CommandPalette canReport />);
    await openWithShortcut();
    fireEvent.change(input(), { target: { value: 'dark theme' } });
    fireEvent.click(screen.getByRole('option', { name: 'Use the dark theme' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem('sb-theme')).toBe('dark');

    await openWithShortcut();
    fireEvent.change(input(), { target: { value: 'zzz' } });
    expect(screen.queryAllByRole('option')).toEqual([]);
    expect(screen.getByText('Nothing matches “zzz”.')).toBeInTheDocument();
    expect(screen.getByText('0 results')).toBeInTheDocument();
  });

  it('closes on a click outside it, or with the shortcut again, and stops listening when gone', async () => {
    const { unmount } = render(<CommandPalette canReport />);
    const dialog = await openWithShortcut();
    // A click on the backdrop lands on the dialog element itself.
    fireEvent.click(dialog);
    expect(dialog).not.toHaveAttribute('open');

    await openWithShortcut();
    fireEvent.keyDown(window, { key: 'K', metaKey: true });
    expect(dialog).not.toHaveAttribute('open');
    unmount();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
  });
});
