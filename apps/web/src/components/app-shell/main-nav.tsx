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

/** The primary navigation; the current page is marked for assistive technology too. */
export function MainNav({ items }: { readonly items: readonly NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main">
      <ul className="flex items-center gap-1">
        {items.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'inline-flex h-9 items-center rounded-md px-3 text-sm font-medium',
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
