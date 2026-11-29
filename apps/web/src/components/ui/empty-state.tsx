import type { ReactNode } from 'react';

/** What to show when a list is empty: what this is, and the next thing to do. */
export function EmptyState({
  title,
  children,
  action,
}: {
  readonly title: string;
  readonly children?: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border-strong px-6 py-10 text-center">
      <p className="text-base font-semibold">{title}</p>
      {children === undefined ? null : (
        <div className="max-w-md text-sm text-text-muted">{children}</div>
      )}
      {action}
    </div>
  );
}
