import type { ReactNode } from 'react';

import { cx } from '@/lib/cx';

export type AlertTone = 'info' | 'warning' | 'danger' | 'success';

const TONES: Record<AlertTone, string> = {
  info: 'border-info bg-info-soft',
  warning: 'border-warning bg-warning-soft',
  danger: 'border-danger bg-danger-soft',
  success: 'border-success bg-success-soft',
};

const TITLE_TONES: Record<AlertTone, string> = {
  info: 'text-info',
  warning: 'text-warning',
  danger: 'text-danger',
  success: 'text-success',
};

/**
 * A message about the page's state. `danger` is announced at once (`role="alert"`); the
 * others politely (`role="status"`).
 */
export function Alert({
  tone = 'info',
  title,
  children,
  className,
}: {
  readonly tone?: AlertTone;
  readonly title: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cx('rounded-md border-l-4 px-4 py-3 text-sm', TONES[tone], className)}
    >
      <p className={cx('font-semibold', TITLE_TONES[tone])}>{title}</p>
      {children === undefined ? null : <div className="mt-1 text-text">{children}</div>}
    </div>
  );
}
