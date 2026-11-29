import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { applyTheme, isTheme, readTheme, THEME_KEY, THEME_SCRIPT } from '@/lib/theme';

import { ThemePicker } from './theme-picker';

beforeEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe('ThemePicker', () => {
  it('is a labelled radio group that applies and remembers the choice', async () => {
    const user = userEvent.setup();
    render(<ThemePicker />);
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked();

    await user.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();

    await user.click(screen.getByRole('radio', { name: 'System' }));
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(window.localStorage.getItem(THEME_KEY)).toBeNull();
  });
});

describe('theme storage', () => {
  it('reads only known values, and survives a storage that throws', () => {
    expect(readTheme({ getItem: () => 'light' })).toBe('light');
    expect(readTheme({ getItem: () => 'sepia' })).toBe('system');
    expect(
      readTheme({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toBe('system');
    expect(isTheme('dark')).toBe(true);
    expect(isTheme(1)).toBe(false);
  });

  it('runs before paint from a script that only touches data-theme', () => {
    window.localStorage.setItem(THEME_KEY, 'light');
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the exact inline script the layout ships
    const run = new Function(THEME_SCRIPT) as () => void;
    run();
    expect(document.documentElement.dataset.theme).toBe('light');
    applyTheme('system', document.documentElement, window.localStorage);
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});
