'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useEffect } from 'react';

import { cx } from '@/lib/cx';
import { type Toast, useToasts } from '@/stores/toast-store';

const TONES: Record<Toast['tone'], string> = {
  success: 'border-success',
  danger: 'border-danger',
  info: 'border-info',
};

/** How long a toast stays: errors longer, so they can be read. */
export const TOAST_MS = { success: 4_000, info: 5_000, danger: 8_000 } as const;

function ToastItem({ toast }: { readonly toast: Toast }) {
  const dismiss = useToasts((state) => state.dismiss);
  useEffect(() => {
    const timer = setTimeout(() => {
      dismiss(toast.id);
    }, TOAST_MS[toast.tone]);
    return () => {
      clearTimeout(timer);
    };
  }, [dismiss, toast.id, toast.tone]);

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      role={toast.tone === 'danger' ? 'alert' : 'status'}
      className={cx(
        'pointer-events-auto flex items-start gap-3 rounded-md border-l-4 bg-surface px-4 py-3 shadow-md',
        TONES[toast.tone],
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{toast.title}</p>
        {toast.description === undefined ? null : (
          <p className="mt-0.5 text-sm text-text-muted">{toast.description}</p>
        )}
      </div>
      <button
        type="button"
        onClick={() => {
          dismiss(toast.id);
        }}
        className="-m-1 rounded-sm p-1 text-text-muted hover:text-text"
        aria-label={`Dismiss: ${toast.title}`}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4">
          <path
            d="m4 4 8 8m0-8-8 8"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </motion.li>
  );
}

/** The toast region, bottom right; each toast announces itself (status, or alert for errors). */
export function Toaster() {
  const toasts = useToasts((state) => state.toasts);
  return (
    <section
      aria-label="Notifications"
      className="pointer-events-none fixed right-4 bottom-4 z-50 w-[min(24rem,calc(100vw-2rem))]"
    >
      <ol className="flex flex-col gap-2">
        <AnimatePresence initial={false}>
          {toasts.map((item) => (
            <ToastItem key={item.id} toast={item} />
          ))}
        </AnimatePresence>
      </ol>
    </section>
  );
}
