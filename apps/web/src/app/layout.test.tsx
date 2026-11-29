// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ 'x-nonce': 'dGVzdC1ub25jZQ==' })),
}));

const { default: RootLayout, instant } = await import('./layout');

describe('the root layout', () => {
  it('gives the theme script the request nonce', async () => {
    const markup = renderToStaticMarkup(await RootLayout({ children: <main>page</main> }));
    expect(markup).toMatch(/<script nonce="dGVzdC1ub25jZQ==">try\{var t=localStorage/);
  });

  it('renders every page for its request, so the nonce can be applied', () => {
    expect(instant).toBe(false);
  });
});
