import type { ReactNode } from 'react';

import { cx } from '@/lib/cx';

const RACKS = [64, 120, 176, 232];
const BAYS = [85, 110, 135, 160, 185];
const DOCKS = [72, 148, 224, 300, 376];

/*
 * Where each marker is in its loop on the first frame (negative delays), so the plan is busy
 * from the start. Literal classes, for Tailwind to find.
 */
const DELAYS = {
  0: undefined,
  3: '[--hero-delay:-3s]',
  6: '[--hero-delay:-6s]',
  9: '[--hero-delay:-9s]',
} as const;

/**
 * An incident on the plan: reported (pulse), given an action (tag), then closed (check); the
 * keyframes are in globals.css. Without motion it stays still: open if `still`, else closed.
 */
function Marker({
  x,
  y,
  delay,
  still = false,
}: {
  readonly x: number;
  readonly y: number;
  readonly delay: keyof typeof DELAYS;
  readonly still?: boolean;
}) {
  return (
    <g transform={`translate(${String(x)} ${String(y)})`} data-still={still || undefined}>
      <g className={cx('*:origin-center *:[transform-box:fill-box]', DELAYS[delay])}>
        <circle
          r="9"
          className="fill-none stroke-accent opacity-0 motion-safe:animate-hero-ring"
          strokeWidth={1.5}
        />
        <circle
          r="6"
          className={cx(
            'fill-accent stroke-surface motion-safe:animate-hero-open',
            still ? 'opacity-100' : 'opacity-0',
          )}
          strokeWidth={2}
        />
        <g className={cx('motion-safe:animate-hero-tag', still ? 'opacity-100' : 'opacity-0')}>
          <rect
            x="14"
            y="-31"
            width="64"
            height="20"
            rx="10"
            className="fill-surface stroke-border-strong"
            strokeWidth={1}
          />
          <circle cx="25" cy="-21" r="5" className="fill-info-soft stroke-info" strokeWidth={1.5} />
          <path
            d="M35 -21h34"
            className="stroke-border-strong"
            strokeWidth={2}
            strokeLinecap="round"
          />
        </g>
        <g className={cx('motion-safe:animate-hero-closed', still ? 'opacity-0' : 'opacity-100')}>
          <circle r="9" className="fill-success-soft stroke-success" strokeWidth={1.5} />
          <path
            d="m-4 0 2.8 2.8 5.2-5.6"
            className="fill-none stroke-success"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </g>
    </g>
  );
}

function Swatch({ children }: { readonly children: ReactNode }) {
  return (
    <svg viewBox="-10 -10 20 20" className="size-4 shrink-0" aria-hidden="true">
      {children}
    </svg>
  );
}

/**
 * The sign-in page's one moment of motion: a warehouse plan where incidents are reported, get
 * a corrective action and close, which is what SafetyBoard is for. SVG and CSS only (no script,
 * nothing to download); decorative, so hidden from assistive technology. Wide screens only.
 */
export function SignInHero() {
  return (
    <div
      aria-hidden="true"
      className="hidden flex-col items-center justify-center gap-8 border-r border-border bg-sunken p-12 lg:flex"
    >
      <svg viewBox="0 0 480 340" className="h-auto w-full max-w-xl" data-hero="site-plan">
        <defs>
          <pattern id="sb-hero-dots" width="16" height="16" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" className="fill-border-strong" opacity="0.35" />
          </pattern>
        </defs>
        <rect width="480" height="340" fill="url(#sb-hero-dots)" />

        {/* The building, its racking, the office, the walkway and the loading docks. */}
        <rect
          x="24"
          y="24"
          width="432"
          height="292"
          rx="12"
          className="fill-surface stroke-border-strong"
          strokeWidth={1.5}
        />
        {RACKS.map((x) => (
          <g key={x}>
            <rect
              x={x}
              y="60"
              width="24"
              height="150"
              rx="2"
              className="fill-sunken stroke-border"
              strokeWidth={1}
            />
            <path
              d={BAYS.map((y) => `M${String(x)} ${String(y)}h24`).join('')}
              className="stroke-border"
              strokeWidth={1}
            />
          </g>
        ))}
        <rect
          x="316"
          y="56"
          width="108"
          height="84"
          rx="6"
          className="fill-sunken stroke-border"
          strokeWidth={1}
        />
        <path d="M370 56v46" className="stroke-border" strokeWidth={1} />
        <path
          d="M40 242H440M40 258H440"
          className="stroke-border-strong"
          strokeWidth={1.5}
          strokeDasharray="6 6"
        />
        {DOCKS.map((x) => (
          <rect
            key={x}
            x={x}
            y="310"
            width="40"
            height="12"
            rx="2"
            className="fill-sunken stroke-border-strong"
            strokeWidth={1}
          />
        ))}

        <Marker x={104} y={118} delay={0} />
        <Marker x={352} y={98} delay={3} />
        <Marker x={300} y={250} delay={6} still />
        <Marker x={360} y={196} delay={9} />
      </svg>

      <ul className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-text-muted">
        <li className="flex items-center gap-2">
          <Swatch>
            <circle r="6" className="fill-accent" />
          </Swatch>
          Reported
        </li>
        <li className="flex items-center gap-2">
          <Swatch>
            <circle r="6" className="fill-info-soft stroke-info" strokeWidth={1.5} />
          </Swatch>
          Action assigned
        </li>
        <li className="flex items-center gap-2">
          <Swatch>
            <circle r="8" className="fill-success-soft stroke-success" strokeWidth={1.5} />
            <path
              d="m-4 0 2.8 2.8 5.2-5.6"
              className="fill-none stroke-success"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Swatch>
          Closed
        </li>
      </ul>
    </div>
  );
}
