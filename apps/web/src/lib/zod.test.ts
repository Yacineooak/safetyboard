import { describe, expect, it } from 'vitest';

import { z } from './zod';

describe('Zod in the web app', () => {
  it('runs jitless, so parsing never needs eval under the CSP', () => {
    expect(z.config().jitless).toBe(true);
    expect(z.object({ title: z.string() }).parse({ title: 'Loose guard rail' })).toEqual({
      title: 'Loose guard rail',
    });
  });
});
