import { describe, expect, it } from 'vitest';

import { hasControlCharacter, singleLineText } from './single-line.js';

const char = (code: number) => String.fromCharCode(code);

describe('singleLineText', () => {
  const schema = singleLineText(20);

  it('trims and keeps ordinary text, punctuation and accents', () => {
    expect(schema.parse('  Spill; bay 3 = wet  ')).toBe('Spill; bay 3 = wet');
    expect(schema.parse('Fuite près du quai')).toBe('Fuite près du quai');
  });

  it('refuses a tab, a line break or any other control character inside', () => {
    for (const code of [0, 9, 10, 13, 27, 0x7f]) {
      expect(schema.safeParse(`Spill${char(code)}=1+1`).success, String(code)).toBe(false);
    }
  });

  it('still applies the length limits', () => {
    expect(schema.safeParse('   ').success).toBe(false);
    expect(schema.safeParse('x'.repeat(21)).success).toBe(false);
  });

  it('finds control characters anywhere', () => {
    expect(hasControlCharacter('plain')).toBe(false);
    expect(hasControlCharacter(`a${char(31)}`)).toBe(true);
  });
});
