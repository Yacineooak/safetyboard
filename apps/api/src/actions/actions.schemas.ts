import { ACTION_STATUSES, actionStatusSchema, OPEN_ACTION_STATUSES } from '@safetyboard/shared';
import { z } from 'zod';

import { pageQueryShape, pageSchema, sortSchema } from '../common/pagination/cursor.js';
import { singleLineText } from '../common/validation/single-line.js';
import type { CorrectiveAction } from '../db/entities/index.js';

const title = singleLineText(200);
const description = z.string().trim().min(1).max(10_000);
const dueDate = z.iso.date().meta({ description: 'Calendar date, YYYY-MM-DD.' });
const version = z
  .number()
  .int()
  .min(1)
  .meta({ description: 'The version you read. A stale version gets 409 conflict.' });

export const actionSchema = z
  .object({
    id: z.uuid(),
    incident_id: z.uuid(),
    title: z.string(),
    description: z.string().nullable(),
    owner_id: z.uuid().nullable(),
    due_date: z.iso.date(),
    status: actionStatusSchema,
    overdue: z.boolean().meta({ description: 'Still open and past its due date (UTC).' }),
    version: z.number().int(),
    created_at: z.iso.datetime(),
    completed_at: z.iso.datetime().nullable(),
  })
  .meta({ id: 'CorrectiveAction' });
export type ActionDto = z.infer<typeof actionSchema>;

export const actionPageSchema = pageSchema(actionSchema, 'CorrectiveActionPage');
export const actionListSchema = z
  .object({ items: z.array(actionSchema) })
  .meta({ id: 'CorrectiveActionList' });
export type ActionList = z.infer<typeof actionListSchema>;

export const ACTION_SORT_FIELDS = ['due_date', 'created_at'] as const;

const booleanFlag = z.enum(['true', 'false']).transform((value) => value === 'true');

export const listActionsQuerySchema = z.strictObject({
  ...pageQueryShape,
  sort: sortSchema(ACTION_SORT_FIELDS, 'due_date'),
  status: z
    .string()
    .transform((raw) => raw.split(',').map((part) => part.trim()))
    .pipe(z.array(z.enum(ACTION_STATUSES)).min(1))
    .optional()
    .meta({ description: `Comma-separated: ${ACTION_STATUSES.join(', ')}.` }),
  incident_id: z.uuid().optional(),
  owner_id: z.uuid().optional(),
  mine: booleanFlag.optional().meta({ description: 'true: only actions the caller owns.' }),
  overdue: booleanFlag.optional().meta({
    description: `true: only ${OPEN_ACTION_STATUSES.join('/')} actions past their due date.`,
  }),
});
export type ListActionsQuery = z.infer<typeof listActionsQuerySchema>;

export const createActionSchema = z
  .strictObject({
    title,
    description: description.nullable().optional(),
    owner_id: z.uuid().nullable().optional(),
    due_date: dueDate,
  })
  .meta({ id: 'CreateCorrectiveAction' });
export type CreateAction = z.infer<typeof createActionSchema>;

export const updateActionSchema = z
  .strictObject({
    version,
    title: title.optional(),
    description: description.nullable().optional(),
    owner_id: z
      .uuid()
      .nullable()
      .optional()
      .meta({ description: 'Assigns the action; null unassigns.' }),
    due_date: dueDate.optional(),
    status: z
      .enum(['open', 'in_progress', 'cancelled'])
      .optional()
      .meta({ description: 'Use the complete endpoint to mark an action done.' }),
  })
  .refine((body) => Object.keys(body).length > 1, 'Send at least one field to change.')
  .meta({ id: 'UpdateCorrectiveAction' });
export type UpdateAction = z.infer<typeof updateActionSchema>;

export const completeActionSchema = z
  .strictObject({ version })
  .meta({ id: 'CompleteCorrectiveAction' });
export type CompleteAction = z.infer<typeof completeActionSchema>;

/** Today's date in UTC, `YYYY-MM-DD`: an action is overdue once its due date is before it. */
export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function toActionDto(action: CorrectiveAction, today: string = todayUtc()): ActionDto {
  return {
    id: action.id,
    incident_id: action.incidentId,
    title: action.title,
    description: action.description,
    owner_id: action.ownerId,
    due_date: action.dueDate,
    status: action.status,
    overdue: OPEN_ACTION_STATUSES.includes(action.status) && action.dueDate < today,
    version: action.version,
    created_at: action.createdAt.toISOString(),
    completed_at: action.completedAt?.toISOString() ?? null,
  };
}
