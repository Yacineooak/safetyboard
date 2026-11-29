/**
 * Masks credentials and personal data that can slip into free text on its way to a log line.
 * Mostly that text is error messages and stacks, which may quote a token, an email address,
 * a connection string or a signed URL.
 *
 * Structured log fields are chosen by allowlists where they are written. This is the safety
 * net for the text those allowlists cannot vet.
 */
const PATTERNS: readonly (readonly [RegExp, string])[] = [
  // Credentials in a URL: scheme://user:password@host. Before emails, which it resembles.
  [/\b([a-z][\w+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[credentials]@'],
  // JSON Web Tokens: three base64url segments, the header starting with `{"` (eyJ).
  [/\beyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]*/g, '[token]'],
  // Authorization header values.
  [/\b(Bearer|Basic)\s+[\w~+/.=-]{8,}/gi, '$1 [token]'],
  // Query parameters that carry secrets: OAuth codes and state, tokens, signed-URL parts.
  [
    /([?&](?:code|state|token|access_token|refresh_token|id_token|password|secret|x-amz-signature|x-amz-credential|x-amz-security-token)=)[^&\s#"']+/gi,
    '$1[redacted]',
  ],
  // Email addresses.
  [/[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]'],
];

/** Returns `text` with tokens, credentials and email addresses replaced by placeholders. */
export function redactLogText(text: string): string {
  return PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
}
