import { sealData } from 'iron-session';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  LOGIN_TTL_SECONDS,
  sealLoginTransaction,
  unsealLoginTransaction,
} from './login-transaction';

const password = 'a-test-only-password-of-32-chars!!';
const transaction = {
  state: 'state-1',
  nonce: 'nonce-1',
  codeVerifier: 'v'.repeat(43),
  returnTo: '/incidents',
};

afterEach(() => {
  vi.useRealTimers();
});

describe('login transactions', () => {
  it('round-trip, and the seal reveals nothing', async () => {
    const seal = await sealLoginTransaction(transaction, password);
    expect(seal).not.toContain('state-1');
    expect(seal).not.toContain('v'.repeat(43));
    expect(await unsealLoginTransaction(seal, password)).toEqual(transaction);
  });

  it('expire after ten minutes', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-29T10:00:00Z') });
    const seal = await sealLoginTransaction(transaction, password);
    vi.setSystemTime(new Date(Date.now() + (LOGIN_TTL_SECONDS + 60) * 1_000));
    expect(await unsealLoginTransaction(seal, password)).toBeUndefined();
  });

  it('are missing when the cookie is absent, forged, sealed elsewhere or malformed', async () => {
    expect(await unsealLoginTransaction(undefined, password)).toBeUndefined();
    expect(await unsealLoginTransaction('', password)).toBeUndefined();
    expect(await unsealLoginTransaction('Fe26.2**forged', password)).toBeUndefined();
    const elsewhere = await sealLoginTransaction(transaction, 'z'.repeat(32));
    expect(await unsealLoginTransaction(elsewhere, password)).toBeUndefined();
    const malformed = await sealData(
      { ...transaction, returnTo: 'https://evil.example' },
      {
        password,
      },
    );
    expect(await unsealLoginTransaction(malformed, password)).toBeUndefined();
    // A path that only leaves the site once normalized is refused too.
    const dotted = await sealData({ ...transaction, returnTo: '/.//evil.example/' }, { password });
    expect(await unsealLoginTransaction(dotted, password)).toBeUndefined();
  });
});
