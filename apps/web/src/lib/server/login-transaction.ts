import { sealData, unsealData } from 'iron-session';

import { isSafeReturnTo } from '@/lib/auth/return-to';
import { z } from '@/lib/zod';

/**
 * The secrets of one sign-in attempt, kept between the redirect to Keycloak and the callback:
 * the PKCE verifier, `state` (binds the callback to this browser) and `nonce` (binds the ID
 * token to this attempt). Sealed into a short-lived httpOnly cookie, separate from the session,
 * and deleted by the callback, so each can be used once.
 */
export const LOGIN_TTL_SECONDS = 600;

const loginTransactionSchema = z.object({
  state: z.string().min(1),
  nonce: z.string().min(1),
  codeVerifier: z.string().min(43),
  // Checked again on the way out: the callback redirects here.
  returnTo: z.string().refine(isSafeReturnTo),
});
export type LoginTransaction = z.infer<typeof loginTransactionSchema>;

export function sealLoginTransaction(
  transaction: LoginTransaction,
  password: string,
): Promise<string> {
  return sealData(transaction, { password, ttl: LOGIN_TTL_SECONDS });
}

/** The transaction, or undefined if the cookie is missing, expired, forged or malformed. */
export async function unsealLoginTransaction(
  seal: string | undefined,
  password: string,
): Promise<LoginTransaction | undefined> {
  if (seal === undefined || seal === '') return undefined;
  try {
    const value = await unsealData<unknown>(seal, { password, ttl: LOGIN_TTL_SECONDS });
    const parsed = loginTransactionSchema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
