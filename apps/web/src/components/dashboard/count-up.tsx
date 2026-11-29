'use client';

import { animate, useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';

const integer = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });

/**
 * A whole number that counts up when it appears. The final value is in the HTML from the
 * start (no JavaScript, screen readers, reduced motion all get it as is); the animation only
 * rewrites the text on screen.
 */
export function CountUp({ value }: { readonly value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion() ?? false;

  useEffect(() => {
    const element = ref.current;
    if (reduced || element === null || value === 0) return;
    const controls = animate(0, value, {
      duration: 0.8,
      ease: 'easeOut',
      onUpdate: (current) => {
        element.textContent = integer.format(current);
      },
    });
    return () => {
      controls.stop();
      element.textContent = integer.format(value);
    };
  }, [reduced, value]);

  return <span ref={ref}>{integer.format(value)}</span>;
}
