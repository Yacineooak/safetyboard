'use client';

import { useRouter } from 'next/navigation';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';

import { bffClient } from '@/lib/bff-client';
import { INCIDENT_STATUS } from '@/lib/labels';
import { applyTheme, type Theme } from '@/lib/theme';

import { SearchIcon } from './search-icon';

/** One thing the palette can do: go somewhere, create something, or change a setting. */
export interface Command {
  readonly id: string;
  readonly group: 'Go to' | 'Create' | 'Incidents' | 'Theme';
  readonly label: string;
  /** Shown after the label: a reference, a status. */
  readonly detail?: string;
  /** Extra words the filter matches, beyond the label. */
  readonly keywords?: string;
  readonly run: () => void;
}

interface IncidentHit {
  readonly id: string;
  readonly reference: string;
  readonly title: string;
  readonly status: keyof typeof INCIDENT_STATUS;
}

/** How long typing must pause before incidents are searched. */
export const SEARCH_DELAY_MS = 200;
const GROUPS: readonly Command['group'][] = ['Incidents', 'Go to', 'Create', 'Theme'];

const PLACES: readonly {
  readonly href: string;
  readonly label: string;
  readonly keywords: string;
}[] = [
  { href: '/', label: 'Dashboard', keywords: 'home kpis overview live activity' },
  { href: '/incidents', label: 'Incidents', keywords: 'list reports search' },
  { href: '/actions', label: 'Corrective actions', keywords: 'board tasks my actions' },
  { href: '/sites', label: 'Sites', keywords: 'locations' },
  { href: '/people', label: 'People', keywords: 'members users team' },
  { href: '/settings', label: 'Settings', keywords: 'preferences theme account' },
];

const THEMES: readonly { readonly theme: Theme; readonly label: string }[] = [
  { theme: 'light', label: 'Use the light theme' },
  { theme: 'dark', label: 'Use the dark theme' },
  { theme: 'system', label: "Follow the system's theme" },
];

/** Keeps the commands whose label, detail or keywords contain every word of the query. */
export function filterCommands(commands: readonly Command[], query: string): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...commands];
  return commands.filter((command) => {
    const text = `${command.label} ${command.detail ?? ''} ${command.keywords ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/**
 * The command palette itself, loaded on first use (CommandPalette owns the button and the
 * shortcut): go to any section, report an incident, find an incident by reference or title,
 * switch the theme. A combobox over a listbox in a native `<dialog>`, which traps focus, makes
 * the page inert and closes on Escape.
 */
export function PaletteDialog({
  open,
  onOpenChange,
  canReport,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly canReport: boolean;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  // Search results, with the query they answer: an older answer never shows for a newer query.
  const [hits, setHits] = useState<{
    readonly term: string;
    readonly items: readonly IncidentHit[];
  }>({ term: '', items: [] });
  const listId = useId();
  const statusId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  // Incidents matching the query, searched once typing pauses; stale answers are dropped.
  const term = query.trim();
  useEffect(() => {
    if (!open || term.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void bffClient()
        .GET('/api/v1/incidents', {
          params: { query: { q: term, limit: 5 } },
          signal: controller.signal,
        })
        .then(({ data }) => {
          if (!controller.signal.aborted) setHits({ term, items: data?.items ?? [] });
        })
        .catch(() => {
          // Offline or refused: the palette still offers everything else.
        });
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, term]);

  const close = () => {
    onOpenChange(false);
  };
  const go = (href: string) => () => {
    close();
    router.push(href);
  };

  const commands = useMemo(() => {
    const all: Command[] = [];
    if (term.length >= 2 && hits.term === term) {
      for (const hit of hits.items) {
        all.push({
          id: `incident-${hit.id}`,
          group: 'Incidents',
          label: hit.title,
          detail: `${hit.reference} · ${INCIDENT_STATUS[hit.status].label}`,
          // The search already matched it on the server.
          keywords: term,
          run: go(`/incidents/${hit.id}`),
        });
      }
    }
    for (const place of PLACES) {
      all.push({
        id: `go-${place.href}`,
        group: 'Go to',
        label: place.label,
        keywords: place.keywords,
        run: go(place.href),
      });
    }
    if (canReport) {
      all.push({
        id: 'create-incident',
        group: 'Create',
        label: 'Report an incident',
        keywords: 'new create report',
        run: go('/incidents/new'),
      });
    }
    for (const { theme, label } of THEMES) {
      all.push({
        id: `theme-${theme}`,
        group: 'Theme',
        label,
        keywords: 'appearance dark light mode',
        run: () => {
          applyTheme(theme, document.documentElement, window.localStorage);
          close();
        },
      });
    }
    return filterCommands(all, query);
    // `go` and `close` only close over the router and the parent's state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hits, term, query, canReport]);

  const selected = Math.min(active, Math.max(commands.length - 1, 0));
  const optionId = (index: number) => `${listId}-option-${String(index)}`;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (commands.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((selected + 1) % commands.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((selected - 1 + commands.length) % commands.length);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActive(commands.length - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      commands[selected]?.run();
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Search and commands"
      onClose={() => {
        onOpenChange(false);
        setQuery('');
        setActive(0);
        setHits({ term: '', items: [] });
      }}
      onClick={(event) => {
        if (event.target === dialog.current) close();
      }}
      className="mx-auto mt-[12vh] w-[min(36rem,calc(100vw-2rem))] overflow-hidden rounded-lg border border-border bg-surface p-0 text-text shadow-md backdrop:bg-[rgb(0_0_0/0.45)] open:opacity-100 open:scale-100 motion-safe:transition-[opacity,scale] motion-safe:duration-[var(--sb-duration-base)] motion-safe:ease-out motion-safe:starting:open:scale-[0.98] motion-safe:starting:open:opacity-0"
    >
      <div className="flex items-center gap-3 border-b border-border px-4">
        <SearchIcon className="size-5 shrink-0 text-text-muted" />
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={commands.length > 0 ? optionId(selected) : undefined}
          aria-describedby={statusId}
          aria-label="Search incidents or type a command"
          placeholder="Search incidents or type a command"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="h-14 w-full bg-transparent text-base outline-none placeholder:text-text-muted"
        />
      </div>

      <div
        id={listId}
        role="listbox"
        aria-label="Results"
        className="max-h-[50vh] overflow-y-auto p-2"
      >
        {GROUPS.map((group) => {
          const members = commands.filter((command) => command.group === group);
          if (members.length === 0) return null;
          const headingId = `${listId}-${group.replace(/\s/g, '-')}`;
          return (
            <div key={group} role="group" aria-labelledby={headingId} className="py-1">
              <div
                id={headingId}
                role="presentation"
                className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-text-muted uppercase"
              >
                {group}
              </div>
              {members.map((command) => {
                const position = commands.indexOf(command);
                const isActive = position === selected;
                return (
                  <div
                    key={command.id}
                    id={optionId(position)}
                    role="option"
                    aria-selected={isActive}
                    onMouseMove={() => {
                      if (!isActive) setActive(position);
                    }}
                    onClick={command.run}
                    className={`flex cursor-pointer items-baseline justify-between gap-4 rounded-md px-3 py-2 text-sm ${
                      isActive ? 'bg-accent-soft text-accent-text' : 'text-text'
                    }`}
                  >
                    <span className="truncate font-medium">{command.label}</span>
                    {command.detail === undefined ? null : (
                      <span
                        className={`shrink-0 text-xs ${isActive ? 'text-accent-text' : 'text-text-muted'}`}
                      >
                        {command.detail}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
        {commands.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-text-muted">
            Nothing matches “{query}”.
          </p>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-4 border-t border-border px-4 py-2 text-xs text-text-muted">
        <p id={statusId} aria-live="polite">
          {commands.length === 1 ? '1 result' : `${String(commands.length)} results`}
        </p>
        <p aria-hidden="true">↑↓ to move · Enter to open · Esc to close</p>
      </div>
    </dialog>
  );
}
