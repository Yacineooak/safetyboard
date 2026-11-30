import type { ReactNode } from 'react';

/**
 * Small line drawings for empty states, drawn in the design tokens only (fills and strokes are
 * Tailwind token classes), so they follow both themes. One accent detail each, never more.
 * Decorative: the empty state's title and text carry the meaning.
 */
export type EmptyIllustration =
  'incidents' | 'search' | 'actions' | 'all-clear' | 'files' | 'history' | 'sites' | 'not-found';

const LINE = { strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** The soft shadow every drawing stands on. */
function Ground() {
  return <ellipse cx="60" cy="73" rx="40" ry="4" className="fill-sunken" />;
}

const DRAWINGS: Record<EmptyIllustration, ReactNode> = {
  // A clipboard with blank lines, and a hazard sign: nothing reported yet.
  incidents: (
    <>
      <Ground />
      <rect
        x="36"
        y="12"
        width="44"
        height="56"
        rx="4"
        className="fill-surface stroke-border-strong"
        {...LINE}
      />
      <rect
        x="48"
        y="8"
        width="20"
        height="8"
        rx="2"
        className="fill-sunken stroke-border-strong"
        {...LINE}
      />
      <path d="M44 30h28M44 40h28M44 50h16" className="stroke-border-strong" {...LINE} />
      <path d="M86 44 99 66H73Z" className="fill-accent-soft stroke-accent" {...LINE} />
      <path d="M86 52v6" className="stroke-accent" {...LINE} strokeWidth={2} />
      <circle cx="86" cy="62" r="1.2" className="fill-accent" />
    </>
  ),
  // A page and a magnifier that finds nothing on it.
  search: (
    <>
      <Ground />
      <rect
        x="28"
        y="12"
        width="48"
        height="56"
        rx="4"
        className="fill-surface stroke-border-strong"
        {...LINE}
      />
      <path d="M36 28h32M36 38h22M36 48h26" className="stroke-border-strong" {...LINE} />
      <circle
        cx="78"
        cy="46"
        r="12"
        className="fill-accent-soft stroke-accent"
        {...LINE}
        strokeWidth={2}
      />
      <path d="m87 55 8 8" className="stroke-accent" {...LINE} strokeWidth={3} />
    </>
  ),
  // A board of three empty columns, one waiting card.
  actions: (
    <>
      <Ground />
      <rect
        x="20"
        y="14"
        width="24"
        height="54"
        rx="3"
        className="fill-sunken stroke-border-strong"
        {...LINE}
      />
      <rect
        x="48"
        y="14"
        width="24"
        height="54"
        rx="3"
        className="fill-sunken stroke-border-strong"
        {...LINE}
      />
      <rect
        x="76"
        y="14"
        width="24"
        height="54"
        rx="3"
        className="fill-sunken stroke-border-strong"
        {...LINE}
      />
      <rect
        x="24"
        y="22"
        width="16"
        height="11"
        rx="2"
        className="fill-surface stroke-accent"
        {...LINE}
      />
      <rect
        x="52"
        y="22"
        width="16"
        height="11"
        rx="2"
        className="fill-none stroke-border-strong"
        {...LINE}
        strokeDasharray="3 3"
      />
      <rect
        x="80"
        y="22"
        width="16"
        height="11"
        rx="2"
        className="fill-none stroke-border-strong"
        {...LINE}
        strokeDasharray="3 3"
      />
    </>
  ),
  // A calendar with a check: nothing past its due date.
  'all-clear': (
    <>
      <Ground />
      <rect
        x="34"
        y="16"
        width="52"
        height="52"
        rx="4"
        className="fill-surface stroke-border-strong"
        {...LINE}
      />
      <path d="M34 28h52M47 11v9M73 11v9" className="stroke-border-strong" {...LINE} />
      <circle cx="60" cy="48" r="11" className="fill-success-soft stroke-success" {...LINE} />
      <path d="m54.5 48 4 4 7-8" className="stroke-success" {...LINE} strokeWidth={2} fill="none" />
    </>
  ),
  // A page with a folded corner and a paper clip waiting for it.
  files: (
    <>
      <Ground />
      <path
        d="M40 12h26l14 14v40a2 2 0 0 1-2 2H40a2 2 0 0 1-2-2V14a2 2 0 0 1 2-2Z"
        className="fill-surface stroke-border-strong"
        {...LINE}
      />
      <path
        d="M66 12v12a2 2 0 0 0 2 2h12M46 40h24M46 48h24M46 56h14"
        className="stroke-border-strong"
        {...LINE}
        fill="none"
      />
      <path
        d="M90 30v22a7 7 0 0 1-14 0V28a4.5 4.5 0 0 1 9 0v22"
        className="stroke-accent"
        {...LINE}
        strokeWidth={2}
        fill="none"
      />
    </>
  ),
  // A timeline with one entry still to come.
  history: (
    <>
      <Ground />
      <path d="M40 16v50" className="stroke-border-strong" {...LINE} />
      <circle cx="40" cy="22" r="4.5" className="fill-accent-soft stroke-accent" {...LINE} />
      <circle cx="40" cy="42" r="4.5" className="fill-surface stroke-border-strong" {...LINE} />
      <circle cx="40" cy="62" r="4.5" className="fill-surface stroke-border-strong" {...LINE} />
      <rect
        x="52"
        y="18"
        width="34"
        height="8"
        rx="2"
        className="fill-surface stroke-accent"
        {...LINE}
      />
      <rect
        x="52"
        y="38"
        width="26"
        height="8"
        rx="2"
        className="fill-none stroke-border-strong"
        {...LINE}
        strokeDasharray="3 3"
      />
      <rect
        x="52"
        y="58"
        width="30"
        height="8"
        rx="2"
        className="fill-none stroke-border-strong"
        {...LINE}
        strokeDasharray="3 3"
      />
    </>
  ),
  // A map pin over an empty patch of ground.
  sites: (
    <>
      <path d="M16 66 46 50h58L74 66Z" className="fill-sunken stroke-border-strong" {...LINE} />
      <path
        d="M48 58h18M66 54h18"
        className="stroke-border-strong"
        {...LINE}
        strokeDasharray="3 3"
      />
      <path
        d="M60 12a13 13 0 0 1 13 13c0 10-13 25-13 25S47 35 47 25a13 13 0 0 1 13-13Z"
        className="fill-accent-soft stroke-accent"
        {...LINE}
      />
      <circle cx="60" cy="25" r="4.5" className="fill-surface stroke-accent" {...LINE} />
    </>
  ),
  // The outline of a page that is not there.
  'not-found': (
    <>
      <Ground />
      <rect
        x="38"
        y="12"
        width="44"
        height="56"
        rx="4"
        className="fill-none stroke-border-strong"
        {...LINE}
        strokeDasharray="4 3"
      />
      <path
        d="M54 33a6 6 0 1 1 9 5.2c-2 1.2-3 2.5-3 4.8v1.5"
        className="stroke-accent"
        {...LINE}
        strokeWidth={2.5}
        fill="none"
      />
      <circle cx="60" cy="52.5" r="1.6" className="fill-accent" />
    </>
  ),
};

export function EmptyStateIllustration({ name }: { readonly name: EmptyIllustration }) {
  return (
    <svg
      viewBox="0 0 120 80"
      aria-hidden="true"
      focusable="false"
      data-illustration={name}
      className="h-16 w-24 shrink-0"
    >
      {DRAWINGS[name]}
    </svg>
  );
}
