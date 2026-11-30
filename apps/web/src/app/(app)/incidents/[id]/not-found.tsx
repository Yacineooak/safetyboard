import { ButtonLink } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';

/** Also what another organization's incident looks like: the API answers 404 for both. */
export default function IncidentNotFound() {
  return (
    <EmptyState
      title="Incident not found"
      illustration="not-found"
      action={
        <ButtonLink href="/incidents" variant="secondary">
          Back to incidents
        </ButtonLink>
      }
    >
      It may have been mistyped, or it belongs to another organization.
    </EmptyState>
  );
}
