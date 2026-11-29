import { Alert } from '@/components/ui/alert';
import { ButtonLink } from '@/components/ui/button';
import { SIGN_IN_ERRORS, type SignInError } from '@/lib/auth/constants';

/**
 * The sign-in call to action. Signing in happens at Keycloak: the button starts the
 * Authorization Code flow through the BFF, and the password is never typed into this app.
 */
export function SignInPanel({
  error,
  returnTo,
}: {
  readonly error: SignInError | undefined;
  readonly returnTo: string;
}) {
  const href = `/api/auth/login?${new URLSearchParams({ returnTo }).toString()}`;
  return (
    <div className="flex flex-col gap-5">
      {error === undefined ? null : (
        <Alert tone={error === 'session_ended' ? 'info' : 'danger'} title="Please sign in again">
          {SIGN_IN_ERRORS[error]}
        </Alert>
      )}
      {/* A full navigation, not a client-side transition: the next stop is Keycloak. */}
      <ButtonLink href={href} prefetch={false} className="w-full">
        Sign in with your organization account
      </ButtonLink>
    </div>
  );
}
