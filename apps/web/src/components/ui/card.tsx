import type { ComponentProps, ReactNode } from 'react';

import { cx } from '@/lib/cx';

/** A surface for one block of content. With a `title`, it is a labelled region. */
export function Card({
  title,
  description,
  actions,
  children,
  className,
  ...props
}: Omit<ComponentProps<'section'>, 'title'> & {
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <section
      className={cx('rounded-lg border border-border bg-surface p-5 shadow-sm', className)}
      {...props}
    >
      {title === undefined ? null : (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">{title}</h2>
            {description === undefined ? null : (
              <p className="mt-1 text-sm text-text-muted">{description}</p>
            )}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}
