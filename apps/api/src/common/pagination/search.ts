/**
 * An `ILIKE` pattern that matches `text` anywhere, with `%`, `_` and the escape character
 * taken literally: a search for `50%` must not match every value.
 */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}
