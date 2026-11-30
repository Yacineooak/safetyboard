import type { ReactNode } from 'react';

import { type EmptyIllustration, EmptyStateIllustration } from './empty-illustrations';

/** What to show when a list is empty: what this is, and the next thing to do. */
export function EmptyState({
  title,
  illustration,
  children,
  action,
}: {
  readonly title: string;
  /** A small decorative drawing above the title; the text carries the meaning. */
  readonly illustration?: EmptyIllustration;
  readonly children?: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border-strong px-6 py-10 text-center">
      {illustration === undefined ? null : (
        <div className="mb-1">
          <EmptyStateIllustration name={illustration} />
        </div>
      )}
      <p className="text-base font-semibold">{title}</p>
      {children === undefined ? null : (
        <div className="max-w-md text-sm text-text-muted">{children}</div>
      )}
      {action}
    </div>
  );
}
