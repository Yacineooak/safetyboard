import type { ReactNode } from 'react';

import { AppShell } from '@/components/app-shell/app-shell';

/** Every page in this group is signed-in only; each one still reads the session itself. */
export default function SignedInLayout({ children }: { readonly children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
