import { create } from 'zustand';

export type ToastTone = 'success' | 'danger' | 'info';

export interface Toast {
  readonly id: number;
  readonly tone: ToastTone;
  readonly title: string;
  readonly description?: string;
}

interface ToastState {
  readonly toasts: readonly Toast[];
  readonly push: (toast: Omit<Toast, 'id'>) => number;
  readonly dismiss: (id: number) => void;
}

/** At most this many toasts are shown; older ones make room. */
export const MAX_TOASTS = 4;

let nextId = 1;

/** Short-lived messages about the outcome of an action (saved, failed, rolled back). */
export const useToasts = create<ToastState>()((set) => ({
  toasts: [],
  push: (toast) => {
    const id = nextId;
    nextId += 1;
    set((state) => ({ toasts: [...state.toasts, { ...toast, id }].slice(-MAX_TOASTS) }));
    return id;
  },
  dismiss: (id) => {
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },
}));

/** For code outside React (mutation callbacks). */
export function toast(tone: ToastTone, title: string, description?: string): number {
  return useToasts
    .getState()
    .push(description === undefined ? { tone, title } : { tone, title, description });
}
