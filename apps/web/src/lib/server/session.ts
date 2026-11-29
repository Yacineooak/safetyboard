import 'server-only';

import {
  type CookieJar as IronCookieJar,
  type CookieStore,
  getIronSession,
  type IronSession,
  type SessionOptions,
} from 'iron-session';
import { cookies } from 'next/headers';
import { connection } from 'next/server';

import { PRIVATE_COOKIE, SESSION_COOKIE } from './cookies';
import { serverEnv } from './env';
import { logEvent } from './log';
import { parseSession, type SessionData } from './session-data';

/** What `getIronSession` accepts: Next's cookie store, or an adapter such as `nextProxyCookies`. */
export type CookieJar = CookieStore | IronCookieJar;

export function sessionOptions(): SessionOptions {
  const env = serverEnv();
  return {
    cookieName: SESSION_COOKIE,
    password: env.SESSION_SECRET,
    ttl: env.SESSION_MAX_AGE_SECONDS,
    // Three tokens sealed together exceed one cookie's 4 KB; iron-session splits the seal
    // across `__Host-sb-session.0`, `.1` and refuses more than four.
    chunk: true,
    cookieOptions: { ...PRIVATE_COOKIE },
    onUnsealError: (reason) => {
      // "expired" is how sessions end; anything else is a rotated secret or tampering.
      if (reason !== 'expired') logEvent('warn', 'Rejected a session cookie', { reason });
    },
  };
}

export interface LoadedSession {
  /** The cookie-backed session, for saving or destroying. */
  readonly iron: IronSession<SessionData>;
  /** Its contents, if they are a valid current session. */
  readonly data: SessionData | undefined;
}

export async function loadSession(jar: CookieJar): Promise<LoadedSession> {
  const iron = await getIronSession<SessionData>(jar, sessionOptions());
  return { iron, data: parseSession({ ...iron }) };
}

/** Replaces the cookie's contents and writes it. */
export async function saveSession(session: LoadedSession['iron'], data: SessionData) {
  Object.assign(session, data);
  await session.save();
}

/**
 * The session of the current request, read-only (Server Components). Always at request time:
 * unsealing checks the seal's expiry against the clock, and the result holds the tokens, so it
 * must never be prerendered or cached (`use cache: private` would keep it in the browser).
 */
export async function currentSession(): Promise<SessionData | undefined> {
  await connection();
  return (await loadSession(await cookies())).data;
}
