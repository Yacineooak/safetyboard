import { z } from 'zod';

/** A validated tenant id. Only values that went through {@link parseTenantId} have this type. */
export const tenantIdSchema = z.uuid().brand<'TenantId'>();
export type TenantId = z.infer<typeof tenantIdSchema>;

/** Returns the tenant id, or undefined if the value is not a UUID (for example a bad claim). */
export function parseTenantId(value: unknown): TenantId | undefined {
  const result = tenantIdSchema.safeParse(value);
  return result.success ? result.data : undefined;
}
