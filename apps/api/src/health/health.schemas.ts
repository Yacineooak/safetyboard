import { z } from 'zod';

export const livenessSchema = z.object({ status: z.literal('ok') }).meta({ id: 'Liveness' });
export type Liveness = z.infer<typeof livenessSchema>;

const checkSchema = z.object({ status: z.enum(['up', 'down']) }).catchall(z.unknown());

/** Terminus health-check result, returned when every dependency is up. */
export const readinessSchema = z
  .object({
    status: z.literal('ok'),
    info: z.record(z.string(), checkSchema),
    error: z.record(z.string(), checkSchema),
    details: z.record(z.string(), checkSchema),
  })
  .meta({ id: 'Readiness' });
