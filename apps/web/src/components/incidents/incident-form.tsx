'use client';

import { type ApiSchemas, SEVERITIES } from '@safetyboard/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { bffClient } from '@/lib/bff-client';
import { nowForDateTimeInput } from '@/lib/format';
import { formValues, incidentFormSchema, issuesByField } from '@/lib/forms';
import { SEVERITY } from '@/lib/labels';
import { ApiProblem, fieldErrors, unwrap } from '@/lib/problem';
import { useBffMutation } from '@/lib/use-bff-mutation';

type Incident = ApiSchemas['IncidentDetail'];
interface Option {
  readonly id: string;
  readonly name: string;
}

/** The `datetime-local` value of an ISO timestamp, in the browser's time zone. */
function toLocalInput(iso: string): string {
  return nowForDateTimeInput(new Date(iso));
}

/**
 * Reports an incident, or edits one (`incident` given). Checks the fields as the API would,
 * inline, before sending; the API's own field errors land on the same fields. A report carries
 * an Idempotency-Key, so a retried submit never creates it twice.
 */
export function IncidentForm({
  sites,
  members,
  incident,
  onDone,
}: {
  readonly sites: readonly Option[];
  readonly members?: readonly Option[];
  readonly incident?: Incident;
  readonly onDone?: () => void;
}) {
  const router = useRouter();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const editing = incident !== undefined;

  const save = useBffMutation(
    async (form: Record<string, string>) => {
      const parsed = incidentFormSchema.safeParse(form);
      if (!parsed.success) throw parsed.error;
      const values = parsed.data;
      if (incident === undefined) {
        return unwrap(
          await bffClient().POST('/api/v1/incidents', {
            body: values,
            params: { header: { 'Idempotency-Key': idempotencyKey } },
          }),
        );
      }
      const before: Record<string, unknown> = { ...incident };
      const changes = Object.fromEntries(
        Object.entries({
          ...values,
          assigned_to: form.assigned_to === '' ? null : (form.assigned_to ?? null),
        }).filter(([key, value]) =>
          key === 'occurred_at'
            ? Date.parse(String(value)) !== Date.parse(incident.occurred_at)
            : value !== before[key],
        ),
      );
      // Nothing changed: no request, no audit entry.
      if (Object.keys(changes).length === 0) return incident;
      return unwrap(
        await bffClient().PATCH('/api/v1/incidents/{id}', {
          params: { path: { id: incident.id } },
          body: { version: incident.version, ...changes },
        }),
      );
    },
    {
      success: (saved) => (editing ? 'Incident updated' : `Reported as ${saved.reference}`),
      failure: editing ? 'Could not save the incident' : 'Could not report the incident',
      refresh: editing,
      onSuccess: (saved) => {
        if (editing) onDone?.();
        else router.push(`/incidents/${saved.id}`);
      },
      onError: (error) => {
        if (error instanceof ApiProblem) setErrors(fieldErrors(error.problem));
      },
    },
  );

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = formValues(new FormData(event.currentTarget));
        const parsed = incidentFormSchema.safeParse(form);
        if (!parsed.success) {
          setErrors(issuesByField(parsed.error));
          return;
        }
        setErrors({});
        save.mutate(form);
      }}
    >
      <Field label="Title" required error={errors.title} hint="What happened, in a few words.">
        <Input name="title" defaultValue={incident?.title} maxLength={200} autoComplete="off" />
      </Field>
      <Field
        label="Description"
        required
        error={errors.description}
        hint="Where, who was involved, what was done straight away."
      >
        <Textarea name="description" defaultValue={incident?.description} rows={5} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Severity" required error={errors.severity}>
          <Select name="severity" defaultValue={incident?.severity ?? 'medium'}>
            {SEVERITIES.map((severity) => (
              <option key={severity} value={severity}>
                {SEVERITY[severity].label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Site" required error={errors.site_id}>
          <Select name="site_id" defaultValue={incident?.site_id ?? ''}>
            <option value="" disabled>
              Choose a site
            </option>
            {sites.map((site) => (
              <option key={site.id} value={site.id}>
                {site.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="When it happened" required error={errors.occurred_at} hint="Your local time.">
          <Input
            name="occurred_at"
            type="datetime-local"
            defaultValue={
              incident === undefined
                ? nowForDateTimeInput(new Date())
                : toLocalInput(incident.occurred_at)
            }
          />
        </Field>
        {members === undefined ? null : (
          <Field label="Assigned to" error={errors.assigned_to}>
            <Select name="assigned_to" defaultValue={incident?.assigned_to ?? ''}>
              <option value="">Unassigned</option>
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      <div className="flex justify-end gap-2">
        {onDone === undefined ? null : (
          <Button variant="secondary" onClick={onDone} disabled={save.isPending}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={save.isPending} aria-busy={save.isPending}>
          {save.isPending ? 'Saving…' : editing ? 'Save changes' : 'Report incident'}
        </Button>
      </div>
    </form>
  );
}
