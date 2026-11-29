import { create } from 'zustand';

export type LiveEventType = 'incident.created' | 'incident.updated' | 'action.updated';

export interface LiveEvent {
  readonly id: string;
  readonly type: LiveEventType;
  readonly receivedAt: number;
  readonly data: Readonly<Record<string, unknown>>;
}

export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

interface LiveState {
  readonly status: LiveStatus;
  readonly events: readonly LiveEvent[];
  readonly setStatus: (status: LiveStatus) => void;
  readonly add: (event: LiveEvent) => void;
}

/** How many recent events the activity feed keeps. */
export const MAX_LIVE_EVENTS = 20;

/** The tenant's live events this tab has received, newest first, and the connection state. */
export const useLive = create<LiveState>()((set) => ({
  status: 'connecting',
  events: [],
  setStatus: (status) => {
    set({ status });
  },
  add: (event) => {
    set((state) =>
      state.events.some((known) => known.id === event.id)
        ? state
        : { events: [event, ...state.events].slice(0, MAX_LIVE_EVENTS) },
    );
  },
}));
