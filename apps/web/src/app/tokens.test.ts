import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * Reads tokens.css itself, so a palette change that breaks WCAG AA fails here, in both themes.
 */
const css = readFileSync(path.join(import.meta.dirname, 'tokens.css'), 'utf8');

function palette(theme: 0 | 1): Map<string, string> {
  const colors = new Map<string, string>();
  for (const [, name, light, dark] of css.matchAll(
    /--sb-color-([a-z-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/g,
  )) {
    colors.set(name ?? '', (theme === 0 ? light : dark) ?? '');
  }
  return colors;
}

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const channel = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.040_45 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const BACKGROUNDS = ['canvas', 'surface', 'sunken'];
const TEXT = ['text', 'text-muted', 'accent-text', 'danger', 'warning', 'success', 'info'];

describe.each([
  ['light', 0],
  ['dark', 1],
] as const)('the %s theme', (_name, theme) => {
  const colors = palette(theme);
  const ratio = (fg: string, bg: string) => {
    const a = colors.get(fg);
    const b = colors.get(bg);
    if (a === undefined || b === undefined) throw new Error(`missing token ${fg} or ${bg}`);
    return contrast(a, b);
  };

  it('defines every color token for both themes, or as another token', () => {
    const declarations = [...css.matchAll(/--sb-color-[a-z-]+:\s*([^;]+);/g)].map(
      ([, value]) => value ?? '',
    );
    expect(declarations.length).toBeGreaterThan(colors.size);
    for (const value of declarations) expect(value).toMatch(/^(light-dark\(|var\(--sb-color-)/);
    expect(colors.size).toBe(declarations.filter((v) => v.startsWith('light-dark(')).length);
  });

  it.each(TEXT.flatMap((fg) => BACKGROUNDS.map((bg) => [fg, bg])))(
    'reads %s on %s at 4.5:1 or more',
    (fg, bg) => {
      expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each([
    ['on-accent', 'accent'],
    ['on-accent', 'accent-hover'],
    ['accent-text', 'accent-soft'],
    ['danger', 'danger-soft'],
    ['warning', 'warning-soft'],
    ['success', 'success-soft'],
    ['info', 'info-soft'],
  ])('reads %s on %s at 4.5:1 or more', (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(
    BACKGROUNDS.flatMap((bg) => [
      ['accent', bg],
      ['border-strong', bg],
      ['chart-low', bg],
      ['chart-medium', bg],
      ['chart-high', bg],
      ['chart-critical', bg],
    ]),
  )('shows %s against %s at 3:1 or more (focus rings, input borders, chart marks)', (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(3);
  });
});
