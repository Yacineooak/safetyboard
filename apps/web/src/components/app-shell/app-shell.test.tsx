import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { isActive, MainNav } from './main-nav';
import { UserMenu, UserMenuSkeleton } from './user-menu';

const pathname = vi.hoisted(() => ({ current: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }));

describe('UserMenu', () => {
  it('names the user and their roles, without exposing anything else', () => {
    render(<UserMenu name="Lukas Brandt" roles={['admin', 'manager']} csrfToken="csrf-1" />);
    expect(screen.getByText('Lukas Brandt')).toBeInTheDocument();
    expect(screen.getByText('Admin')).toBeInTheDocument();
    expect(screen.getByText('Manager')).toBeInTheDocument();
  });

  it('signs out with a same-origin POST carrying the CSRF token', () => {
    const { container } = render(<UserMenu name="Lukas Brandt" roles={[]} csrfToken="csrf-1" />);
    const button = screen.getByRole('button', { name: 'Sign out' });
    const form = button.closest('form');
    expect(form).toHaveAttribute('action', '/api/auth/logout');
    expect(form).toHaveAttribute('method', 'post');
    expect(button).toHaveAttribute('type', 'submit');
    const hidden = container.querySelector('input[type="hidden"]');
    expect(hidden).toHaveAttribute('name', 'csrf_token');
    expect(hidden).toHaveAttribute('value', 'csrf-1');
  });

  it('says it is loading while the session streams in', () => {
    render(<UserMenuSkeleton />);
    expect(screen.getByLabelText('Loading your account')).toHaveAttribute('aria-busy', 'true');
  });
});

describe('MainNav', () => {
  const items = [
    { href: '/', label: 'Dashboard' },
    { href: '/incidents', label: 'Incidents' },
  ];

  it('is a labelled navigation landmark that marks the current page', () => {
    pathname.current = '/incidents/abc';
    render(<MainNav items={items} />);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Incidents' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('matches the dashboard exactly and sections by prefix', () => {
    expect(isActive('/', '/')).toBe(true);
    expect(isActive('/incidents', '/')).toBe(false);
    expect(isActive('/incidents', '/incidents')).toBe(true);
    expect(isActive('/incidents/new', '/incidents')).toBe(true);
    expect(isActive('/incidents-archive', '/incidents')).toBe(false);
  });
});
