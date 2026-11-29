/**
 * The color theme: the system's by default, or the user's choice, kept in localStorage and
 * applied as `data-theme` on <html> (tokens.css switches `color-scheme` on it). A tiny inline
 * script in the root layout applies a stored choice before the first paint, so there is no
 * flash of the wrong theme.
 */
export const THEME_KEY = 'sb-theme';
export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

/** Runs before hydration; kept tiny and free of dependencies. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem('${THEME_KEY}');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;

export function readTheme(storage: Pick<Storage, 'getItem'>): Theme {
  try {
    const value = storage.getItem(THEME_KEY);
    return isTheme(value) ? value : 'system';
  } catch {
    return 'system';
  }
}

const CHANGE_EVENT = 'sb-theme-change';

/** For `useSyncExternalStore`: theme changes in this tab, and in others (storage events). */
export function subscribeTheme(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export function applyTheme(
  theme: Theme,
  root: HTMLElement,
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
): void {
  if (theme === 'system') {
    delete root.dataset.theme;
    storage.removeItem(THEME_KEY);
  } else {
    root.dataset.theme = theme;
    storage.setItem(THEME_KEY, theme);
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE_EVENT));
}
