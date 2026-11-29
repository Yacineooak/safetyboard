'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cx } from '@/lib/cx';

export interface NavItem {
  readonly href: string;
  readonly label: string;
}

/** Whether `href` is the current section: exact for the dashboard, by prefix otherwise. */
export function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

/** The links themselves; `pathname` marks the current section (none while it is unknown). */
export function NavList({
  items,
  pathname,
}: {
  readonly items: readonly NavItem[];
  readonly pathname?: string;
}) {
  return (
    <nav aria-label="Main" className="-mx-1 overflow-x-auto">
      <ul className="flex items-center gap-1 px-1">
        {items.map((item) => {
          const active = pathname !== undefined && isActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'inline-flex h-9 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap',
                  active ? 'bg-accent-soft text-accent-text' : 'text-text-muted hover:bg-sunken',
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * The primary navigation, with the current section marked for assistive technology too. The
 * path is request-time data on dynamic routes, so the app shell renders this inside a
 * Suspense boundary with `NavList` (no current section) as its fallback.
 */
export function MainNav({ items }: { readonly items: readonly NavItem[] }) {
  return <NavList items={items} pathname={usePathname()} />;
}
