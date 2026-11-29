import Link from 'next/link';

/** The product mark: a shield with a check. Decorative next to the name. */
export function BrandMark({ className = 'size-7' }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <path
        d="M16 2.5 4.5 6.8v8.4c0 7.2 4.9 12.4 11.5 14.3 6.6-1.9 11.5-7.1 11.5-14.3V6.8L16 2.5Z"
        fill="var(--sb-color-accent)"
      />
      <path
        d="m10.5 16.2 3.8 3.8 7.4-8"
        fill="none"
        stroke="var(--sb-color-on-accent)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Brand() {
  return (
    <Link href="/" className="inline-flex items-center gap-2 rounded-md text-base font-semibold">
      <BrandMark />
      <span>SafetyBoard</span>
    </Link>
  );
}
