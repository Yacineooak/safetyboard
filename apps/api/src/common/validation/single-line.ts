import { z } from 'zod';

/** Whether text holds a control character (C0 or DEL). A one-line field never needs one. */
export function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * A trimmed one-line text field: titles and names. They end up in CSV exports and reminder
 * emails, where a tab or a line break could start a new cell or a new line.
 */
export function singleLineText(max: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine(
      (value) => !hasControlCharacter(value),
      'Must be one line, without control characters.',
    );
}
