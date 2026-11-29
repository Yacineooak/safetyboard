/**
 * Names shared by the server and the browser. The CSRF cookie is the one cookie page scripts
 * may read; the session cookies are httpOnly and never visible to them.
 */
export const CSRF_COOKIE = '__Host-sb-csrf';
export const CSRF_HEADER = 'x-csrf-token';
export const CSRF_FIELD = 'csrf_token';

/** Why the sign-in page was shown, from `/login?error=`. */
export const SIGN_IN_ERRORS = {
  expired: 'Your sign-in took too long or was started in another tab. Please try again.',
  denied: 'Sign-in was cancelled.',
  failed: 'Sign-in failed. Please try again.',
  no_tenant: 'Your account is not assigned to an organization yet. Ask an administrator.',
  session_ended: 'Your session has ended. Please sign in again.',
  unavailable: 'Sign-in is temporarily unavailable. Please try again in a moment.',
} as const;
export type SignInError = keyof typeof SIGN_IN_ERRORS;

export function signInError(value: string | null | undefined): SignInError | undefined {
  return value !== null && value !== undefined && Object.hasOwn(SIGN_IN_ERRORS, value)
    ? (value as SignInError)
    : undefined;
}
