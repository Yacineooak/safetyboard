/**
 * The actions board's views. Kept out of the board's client module: Server Components import
 * these as values, and anything exported from a 'use client' file reaches the server only as a
 * client reference.
 */
export const BOARD_VIEWS = ['mine', 'overdue', 'all'] as const;
export type BoardView = (typeof BOARD_VIEWS)[number];

/** The most actions one board view shows (one API page). */
export const BOARD_LIMIT = 100;

export function boardView(value: string | string[] | undefined): BoardView {
  return BOARD_VIEWS.find((view) => view === value) ?? 'mine';
}

/** The `GET /api/v1/actions` query of a view, soonest due first. */
export function boardQuery(view: BoardView) {
  return {
    limit: BOARD_LIMIT,
    sort: 'due_date' as const,
    ...(view === 'mine' ? { mine: 'true' as const } : {}),
    ...(view === 'overdue' ? { overdue: 'true' as const } : {}),
  };
}

export interface IncidentRef {
  readonly reference: string;
  readonly title: string;
  readonly closed: boolean;
}
