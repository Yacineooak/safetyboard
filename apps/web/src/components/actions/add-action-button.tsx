'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { bffClient } from '@/lib/bff-client';
import { utcToday } from '@/lib/format';
import { actionFormSchema, formValues, issuesByField } from '@/lib/forms';
import { ApiProblem, fieldErrors, unwrap } from '@/lib/problem';
import { useBffMutation } from '@/lib/use-bff-mutation';

const WEEK_MS = 7 * 24 * 3_600_000;

/** Adds a corrective action to an incident (managers and admins). */
export function AddActionButton({
  incidentId,
  members,
}: {
  readonly incidentId: string;
  readonly members: readonly { readonly id: string; readonly name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [defaultDue, setDefaultDue] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const add = useBffMutation(
    async (values: Record<string, string>) => {
      const parsed = actionFormSchema.parse(values);
      return unwrap(
        await bffClient().POST('/api/v1/incidents/{incidentId}/actions', {
          params: { path: { incidentId } },
          body: {
            title: parsed.title,
            due_date: parsed.due_date,
            ...(parsed.description === '' ? {} : { description: parsed.description }),
            owner_id: parsed.owner_id === '' ? null : parsed.owner_id,
          },
        }),
      );
    },
    {
      success: 'Corrective action added',
      failure: 'Could not add the corrective action',
      onSuccess: () => {
        setOpen(false);
      },
      onError: (error) => {
        if (error instanceof ApiProblem) setErrors(fieldErrors(error.problem));
      },
    },
  );

  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          setErrors({});
          // A week from today by default.
          setDefaultDue(utcToday(Date.now() + WEEK_MS));
          setOpen(true);
        }}
      >
        Add corrective action
      </Button>
      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title="Add a corrective action"
        description="What must change so this does not happen again, who owns it and by when."
      >
        {open ? (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const values = formValues(new FormData(event.currentTarget));
              const parsed = actionFormSchema.safeParse(values);
              if (!parsed.success) {
                setErrors(issuesByField(parsed.error));
                return;
              }
              setErrors({});
              add.mutate(values);
            }}
          >
            <Field label="Title" required error={errors.title}>
              <Input name="title" maxLength={200} autoComplete="off" />
            </Field>
            <Field label="Details" error={errors.description}>
              <Textarea name="description" rows={3} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Owner" error={errors.owner_id}>
                <Select name="owner_id" defaultValue="">
                  <option value="">Unassigned</option>
                  {members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Due date" required error={errors.due_date}>
                <Input name="due_date" type="date" defaultValue={defaultDue} />
              </Field>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                disabled={add.isPending}
                onClick={() => {
                  setOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={add.isPending} aria-busy={add.isPending}>
                {add.isPending ? 'Adding…' : 'Add action'}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </>
  );
}
