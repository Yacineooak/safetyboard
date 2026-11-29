'use client';

import { motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';

/**
 * Re-mounted on every navigation, so each page fades in. Under the user's reduced-motion
 * setting the page simply appears: MotionConfig's `reducedMotion="user"` only drops the
 * movement and would keep the fade, so the entry animation is skipped here.
 */
export default function PageTransition({ children }: { readonly children: ReactNode }) {
  const reduced = useReducedMotion() ?? false;
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  );
}
