import { BrandMark } from '@/components/app-shell/brand';
import { ButtonLink } from '@/components/ui/button';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
      <BrandMark className="size-10" />
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="max-w-sm text-sm text-text-muted">
        The page you asked for does not exist, or it moved.
      </p>
      <ButtonLink href="/" variant="secondary">
        Go to the dashboard
      </ButtonLink>
    </main>
  );
}
