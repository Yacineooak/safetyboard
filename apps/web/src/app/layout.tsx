import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';

import { NONCE_HEADER } from '@/lib/server/security-headers';
import { THEME_SCRIPT } from '@/lib/theme';

import './globals.css';

export const metadata: Metadata = {
  title: { default: 'SafetyBoard', template: '%s · SafetyBoard' },
  description:
    'Report safety incidents, assign corrective actions and track them to closure across every site.',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f6f5f2' },
    { media: '(prefers-color-scheme: dark)', color: '#121110' },
  ],
};

/**
 * Every page renders for its request (ADR-0011): its scripts must carry that request's CSP
 * nonce, which a shell prerendered at build time cannot. This opts the whole app out of
 * static shells.
 */
export const instant = false;

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  // Set by proxy.ts for every page request.
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  return (
    // The theme script may set data-theme before React hydrates: that is expected.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies a stored theme choice before the first paint (no flash of the wrong theme). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="bg-canvas text-text antialiased">{children}</body>
    </html>
  );
}
