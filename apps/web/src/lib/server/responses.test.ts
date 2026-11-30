// @vitest-environment node
import { NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';

import { redirectWithCookies, seeOther } from './responses';

const APP = 'https://app.example';
const location = (response: Response) => response.headers.get('location');

describe('seeOther', () => {
  it('redirects to a path on this app, uncached', () => {
    const response = seeOther('/incidents?status=reported', APP);
    expect(response.status).toBe(303);
    expect(location(response)).toBe(`${APP}/incidents?status=reported`);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('never lets a string target leave the origin', () => {
    for (const target of ['//evil.example/', 'https://evil.example/x', '/\\evil.example']) {
      expect(location(seeOther(target, APP))).toBe(`${APP}/`);
    }
  });

  it('follows a URL the server built, such as the identity provider', () => {
    const idp = new URL('https://id.example/realms/r/protocol/openid-connect/auth?x=1');
    expect(location(seeOther(idp, APP))).toBe(idp.href);
  });

  it('keeps the cookies already set when redirecting', () => {
    const from = NextResponse.next();
    from.cookies.set('a', '1');
    const response = redirectWithCookies(from, '//evil.example', APP);
    expect(location(response)).toBe(`${APP}/`);
    expect(response.cookies.get('a')?.value).toBe('1');
  });
});
