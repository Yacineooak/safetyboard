import type { EntityManager } from 'typeorm';

import { IdempotencyKey } from '../../db/entities/index.js';
import { ProblemException } from '../problem/problem.exception.js';

export interface StoredResponse<Body> {
  readonly status: number;
  readonly body: Body;
}

/**
 * Runs `create` at most once per (tenant, key), inside the request's tenant transaction:
 *
 * - The key is claimed with an insert first. A concurrent request with the same key blocks on
 *   that row until the first transaction ends, then sees its stored response.
 * - The response is stored in the same transaction as the created rows: if the create fails,
 *   both roll back and the key can be used again.
 * - The same key with a different body (or another caller) is rejected with 422.
 */
export async function onceForKey<Body>(
  manager: EntityManager,
  claim: { readonly tenantId: string; readonly key: string; readonly hash: string },
  create: () => Promise<StoredResponse<Body>>,
): Promise<StoredResponse<Body> & { readonly replayed: boolean }> {
  const claimed = await manager
    .createQueryBuilder()
    .insert()
    .into(IdempotencyKey)
    .values({ tenantId: claim.tenantId, key: claim.key, requestHash: claim.hash, response: null })
    .orIgnore()
    .returning(['key'])
    .execute();

  if ((claimed.raw as unknown[]).length === 0) {
    const existing = await manager.findOneByOrFail(IdempotencyKey, { key: claim.key });
    if (existing.requestHash !== claim.hash) {
      throw new ProblemException(
        'unprocessable-content',
        'This Idempotency-Key was already used for a different request. Use a new key.',
      );
    }
    // Unreachable once the first request has committed, which the claim waited for.
    if (existing.response === null) {
      throw new ProblemException('conflict', 'A request with this Idempotency-Key is in progress.');
    }
    return { ...(existing.response as unknown as StoredResponse<Body>), replayed: true };
  }

  const response = await create();
  // Row-level security scopes the update to the tenant, whose keys are unique.
  await manager.query(`UPDATE idempotency_keys SET response = $1::jsonb WHERE key = $2`, [
    JSON.stringify(response),
    claim.key,
  ]);
  return { ...response, replayed: false };
}
