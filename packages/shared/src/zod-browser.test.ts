import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('configureZodForBrowsers', () => {
  it('keeps compiled parsers on servers', async () => {
    const { z } = await import('zod');
    await import('./zod-browser.js');
    expect(z.config().jitless).not.toBe(true);
  });

  it('turns them off in browsers, where the CSP forbids eval', async () => {
    vi.stubGlobal('window', {});
    const { z } = await import('zod');
    await import('./zod-browser.js');
    expect(z.config().jitless).toBe(true);
  });
});
