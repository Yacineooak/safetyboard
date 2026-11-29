'use client';

import { useId, useSyncExternalStore } from 'react';

import { cx } from '@/lib/cx';
import { applyTheme, readTheme, subscribeTheme, type Theme, THEMES } from '@/lib/theme';

const LABELS: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' };

/** System, light or dark: a radio group, keyboard-operable with the arrow keys. */
export function ThemePicker() {
  const theme = useSyncExternalStore(
    subscribeTheme,
    () => readTheme(window.localStorage),
    () => 'system' as const,
  );
  const name = useId();

  return (
    <fieldset>
      <legend className="text-sm font-medium">Theme</legend>
      <div className="mt-2 inline-flex rounded-md border border-border-strong bg-surface p-0.5">
        {THEMES.map((option) => (
          <label
            key={option}
            className={cx(
              'cursor-pointer rounded-sm px-3 py-1.5 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus',
              theme === option ? 'bg-accent text-on-accent' : 'text-text-muted hover:bg-sunken',
            )}
          >
            <input
              type="radio"
              name={name}
              value={option}
              checked={theme === option}
              onChange={() => {
                applyTheme(option, document.documentElement, window.localStorage);
              }}
              className="sr-only"
            />
            {LABELS[option]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
