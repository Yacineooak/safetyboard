'use client';

import { motion } from 'motion/react';
import type { ReactNode } from 'react';

/**
 * Re-mounted on every navigation, so each page fades in. Motion follows the user's
 * reduced-motion setting (MotionConfig in the providers): with it, the page simply appears.
 */
export default function PageTransition({ children }: { readonly children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  );
}
