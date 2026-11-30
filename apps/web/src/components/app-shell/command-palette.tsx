'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';

import { SearchIcon } from './search-icon';

// The dialog, its commands and the incident search load on first use, not with every page:
// the header only carries this button and the shortcut.
const PaletteDialog = dynamic(
  () => import('./palette-dialog').then((module) => module.PaletteDialog),
  { ssr: false },
);

/** Starts loading the dialog early, when the pointer or focus reaches the button. */
function preload() {
  void import('./palette-dialog');
}

const SHORTCUT = 'Control+K Meta+K';

/**
 * The keyboard way around the app (Ctrl+K or ⌘K, or this button): go to any section, report
 * an incident, find an incident by reference or title, switch the theme. See PaletteDialog.
 */
export function CommandPalette({ canReport }: { readonly canReport: boolean }) {
  const [open, setOpen] = useState(false);
  // Mounted once asked for, and kept: closing it again is the dialog's own business.
  const [used, setUsed] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  // Ctrl+K / ⌘K anywhere opens it (or closes it again).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setUsed(true);
        setOpen((current) => !current);
      }
    };
    window.addEventListener('keydown', onKey);
    // The server-rendered button arrives before this listener exists, and a shortcut pressed
    // in between does nothing. So it is advertised (aria-keyshortcuts) only from here on, and
    // that attribute tells assistive technology and the end-to-end tests the page is ready.
    const element = button.current;
    element?.setAttribute('aria-keyshortcuts', SHORTCUT);
    return () => {
      window.removeEventListener('keydown', onKey);
      element?.removeAttribute('aria-keyshortcuts');
    };
  }, []);

  return (
    <>
      <button
        ref={button}
        type="button"
        onPointerEnter={preload}
        onFocus={preload}
        onClick={() => {
          setUsed(true);
          setOpen(true);
        }}
        className="flex h-9 items-center gap-2 rounded-md border border-border bg-canvas px-2.5 text-sm text-text-muted transition-colors hover:border-border-strong hover:text-text md:w-56"
      >
        <SearchIcon className="size-4 shrink-0" />
        <span className="sr-only md:not-sr-only">Search or jump to…</span>
        <kbd
          aria-hidden="true"
          className="ml-auto hidden rounded-sm border border-border bg-surface px-1.5 font-sans text-xs md:inline"
        >
          Ctrl K
        </kbd>
      </button>
      {used ? <PaletteDialog open={open} onOpenChange={setOpen} canReport={canReport} /> : null}
    </>
  );
}
