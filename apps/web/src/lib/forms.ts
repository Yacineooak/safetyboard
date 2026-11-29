import { severitySchema } from '@safetyboard/shared';
import { z } from '@/lib/zod';

import { localDateTimeToIso } from './format';

/**
 * Client-side checks for the forms, with the API's own limits, so most mistakes are caught
 * inline before a request. The API validates again; its field errors land on the same fields.
 */
const required = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `${label} must be at most ${max.toLocaleString('en')} characters.`);

/** A little slack for clocks that run slightly ahead, like the API's. */
const FUTURE_TOLERANCE_MS = 5 * 60_000;

export const incidentFormSchema = z.object({
  title: required('A title', 200),
  description: required('A description', 10_000),
  severity: severitySchema,
  site_id: z.uuid('Choose a site.'),
  occurred_at: z.string().transform((value, context) => {
    const iso = localDateTimeToIso(value);
    if (iso === undefined) {
      context.addIssue({ code: 'custom', message: 'Enter when it happened.' });
      return z.NEVER;
    }
    if (Date.parse(iso) > Date.now() + FUTURE_TOLERANCE_MS) {
      context.addIssue({ code: 'custom', message: 'It cannot have happened in the future.' });
      return z.NEVER;
    }
    return iso;
  }),
});
export type IncidentFormValues = z.infer<typeof incidentFormSchema>;

export const actionFormSchema = z.object({
  title: required('A title', 200),
  description: z.string().trim().max(10_000, 'The description is too long.'),
  owner_id: z.union([z.uuid(), z.literal('')]),
  due_date: z.iso.date('Choose a due date.'),
});

export const siteFormSchema = z.object({
  name: required('A name', 200),
  address: z.string().trim().max(500, 'The address must be at most 500 characters.'),
});

/** Field → first message, from a failed parse. */
export function issuesByField(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? '');
    if (field !== '' && !(field in errors)) errors[field] = issue.message;
  }
  return errors;
}

/** The form's values as strings, the way `FormData` holds them. */
export function formValues(form: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of form) if (typeof value === 'string') values[key] = value;
  return values;
}
