import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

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

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    // The theme script may set data-theme before React hydrates: that is expected.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies a stored theme choice before the first paint (no flash of the wrong theme). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="bg-canvas text-text antialiased">{children}</body>
    </html>
  );
}
