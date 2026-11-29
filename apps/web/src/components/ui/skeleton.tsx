import { cx } from '@/lib/cx';

/**
 * A placeholder while content streams in. Hidden from assistive technology: the region that
 * is loading says so once (`aria-busy`), not every bar.
 */
export function Skeleton({ className }: { readonly className?: string }) {
  return <div aria-hidden="true" className={cx('animate-pulse rounded-md bg-sunken', className)} />;
}
