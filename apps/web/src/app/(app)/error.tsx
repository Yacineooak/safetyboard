'use client';

import { Alert } from '@/components/ui/alert';
import { Button, ButtonLink } from '@/components/ui/button';

/** When a page cannot load (the API is down, say): what happened, and a way to try again. */
export default function SignedInError({
  error,
  reset,
}: {
  readonly error: Error & { readonly digest?: string };
  readonly reset: () => void;
}) {
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4 py-12">
      <Alert tone="danger" title="This page could not be loaded">
        Something went wrong on our side, or a service is briefly unavailable. Your data is safe.
        {error.digest === undefined ? null : (
          <span className="mt-1 block text-xs text-text-muted">Reference: {error.digest}</span>
        )}
      </Alert>
      <div className="flex gap-2">
        <Button onClick={reset}>Try again</Button>
        <ButtonLink href="/" variant="secondary">
          Go to the dashboard
        </ButtonLink>
      </div>
    </div>
  );
}
