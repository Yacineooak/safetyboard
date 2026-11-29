import type { ReactNode } from 'react';

import { AppShell } from '@/components/app-shell/app-shell';
import { Providers } from '@/components/providers';

/** Every page in this group is signed-in only; each one still reads the session itself. */
export default function SignedInLayout({ children }: { readonly children: ReactNode }) {
  return (
    <Providers>
      <AppShell>{children}</AppShell>
    </Providers>
  );
}
