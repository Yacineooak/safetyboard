import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SignInHero } from './sign-in-hero';

describe('SignInHero', () => {
  it('is decoration only, on wide screens, with a legend for its three states', () => {
    const { container } = render(<SignInHero />);
    const hero = container.firstElementChild;
    expect(hero).toHaveAttribute('aria-hidden', 'true');
    expect(hero).toHaveClass('hidden', 'lg:flex');
    expect(hero?.textContent).toBe('ReportedAction assignedClosed');
    // Four incidents on the plan, each drawn in its three states.
    const plan = container.querySelector('svg[data-hero="site-plan"]');
    const markers = plan?.querySelectorAll('g[transform^="translate"]') ?? [];
    expect(markers).toHaveLength(4);
    // It moves only when motion is welcome; still, one incident is open and the rest closed.
    for (const marker of markers) {
      const [ring, open, tag, closed] = [...(marker.firstElementChild?.children ?? [])];
      const still = marker.hasAttribute('data-still');
      expect(ring).toHaveClass('opacity-0', 'motion-safe:animate-hero-ring');
      expect(open).toHaveClass(
        still ? 'opacity-100' : 'opacity-0',
        'motion-safe:animate-hero-open',
      );
      expect(tag).toHaveClass(still ? 'opacity-100' : 'opacity-0', 'motion-safe:animate-hero-tag');
      expect(closed).toHaveClass(still ? 'opacity-0' : 'opacity-100');
    }
    expect(plan?.querySelectorAll('[data-still]')).toHaveLength(1);
    // Tokens only: no literal colors anywhere in the drawing.
    expect(hero?.outerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
    expect(container.querySelector('a, button, [tabindex]')).toBeNull();
  });
});
