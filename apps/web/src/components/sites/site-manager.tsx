'use client';

import type { ApiSchemas } from '@safetyboard/shared';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input } from '@/components/ui/field';
import { bffClient } from '@/lib/bff-client';
import { formatDate } from '@/lib/format';
import { formValues, issuesByField, siteFormSchema } from '@/lib/forms';
import { ApiProblem, fieldErrors, unwrap } from '@/lib/problem';
import { useBffMutation } from '@/lib/use-bff-mutation';

type Site = ApiSchemas['Site'];

function SiteForm({ site, onDone }: { readonly site?: Site; readonly onDone: () => void }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useBffMutation(
    async (values: { readonly name: string; readonly address: string }) => {
      const body = { name: values.name, address: values.address === '' ? null : values.address };
      return site === undefined
        ? unwrap(await bffClient().POST('/api/v1/sites', { body }))
        : unwrap(
            await bffClient().PATCH('/api/v1/sites/{id}', {
              params: { path: { id: site.id } },
              body,
            }),
          );
    },
    {
      success: (saved) => (site === undefined ? `Added ${saved.name}` : `Saved ${saved.name}`),
      failure: site === undefined ? 'Could not add the site' : 'Could not save the site',
      onSuccess: onDone,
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
        const parsed = siteFormSchema.safeParse(formValues(new FormData(event.currentTarget)));
        if (!parsed.success) {
          setErrors(issuesByField(parsed.error));
          return;
        }
        setErrors({});
        save.mutate(parsed.data);
      }}
    >
      <Field label="Name" required error={errors.name} hint="Unique in your organization.">
        <Input name="name" defaultValue={site?.name} maxLength={200} autoComplete="off" />
      </Field>
      <Field label="Address" error={errors.address}>
        <Input
          name="address"
          defaultValue={site?.address ?? ''}
          maxLength={500}
          autoComplete="off"
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone} disabled={save.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending} aria-busy={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  );
}

/**
 * The tenant's sites. Admins add, rename and delete them (a site with incidents cannot be
 * deleted: the API answers 409, shown as a toast); everyone else reads the list.
 */
export function SiteManager({
  sites,
  canManage,
}: {
  readonly sites: readonly Site[];
  readonly canManage: boolean;
}) {
  const [editing, setEditing] = useState<Site | 'new' | undefined>();
  const [deleting, setDeleting] = useState<Site | undefined>();
  const remove = useBffMutation(
    async (site: Site) => {
      unwrap(await bffClient().DELETE('/api/v1/sites/{id}', { params: { path: { id: site.id } } }));
      return site;
    },
    {
      success: (site) => `Deleted ${site.name}`,
      failure: 'Could not delete the site',
      onSuccess: () => {
        setDeleting(undefined);
      },
      onError: () => {
        setDeleting(undefined);
      },
    },
  );
  const close = () => {
    setEditing(undefined);
  };

  return (
    <div className="flex flex-col gap-4">
      {canManage ? (
        <div>
          <Button
            onClick={() => {
              setEditing('new');
            }}
          >
            Add a site
          </Button>
        </div>
      ) : null}
      {sites.length === 0 ? (
        <EmptyState title="No sites yet" illustration="sites">
          {canManage
            ? 'Add the places where your teams work; incidents are reported against them.'
            : 'An admin adds sites.'}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface shadow-sm">
          {sites.map((site) => (
            <li
              key={site.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="font-medium">{site.name}</p>
                <p className="text-sm text-text-muted">
                  {site.address ?? 'No address'} · added{' '}
                  <time dateTime={site.created_at}>{formatDate(site.created_at)}</time>
                </p>
              </div>
              {canManage ? (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`Edit ${site.name}`}
                    onClick={() => {
                      setEditing(site);
                    }}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete ${site.name}`}
                    onClick={() => {
                      setDeleting(site);
                    }}
                  >
                    Delete
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={editing !== undefined}
        onClose={close}
        title={editing === 'new' ? 'Add a site' : 'Edit site'}
      >
        {editing === undefined ? null : (
          <SiteForm
            key={editing === 'new' ? 'new' : editing.id}
            {...(editing === 'new' ? {} : { site: editing })}
            onDone={close}
          />
        )}
      </Dialog>
      <ConfirmDialog
        open={deleting !== undefined}
        title={`Delete ${deleting?.name ?? 'this site'}?`}
        description="Only a site without incidents can be deleted. This cannot be undone."
        confirmLabel="Delete site"
        pending={remove.isPending}
        onConfirm={() => {
          if (deleting !== undefined) remove.mutate(deleting);
        }}
        onCancel={() => {
          setDeleting(undefined);
        }}
      />
    </div>
  );
}
