'use client';

import type { ApiSchemas } from '@safetyboard/shared';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';

import { IncidentForm } from './incident-form';

interface Option {
  readonly id: string;
  readonly name: string;
}

export function EditIncidentButton({
  incident,
  sites,
  members,
}: {
  readonly incident: ApiSchemas['IncidentDetail'];
  readonly sites: readonly Option[];
  readonly members: readonly Option[];
}) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
  };
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setOpen(true);
        }}
      >
        Edit
      </Button>
      <Dialog open={open} onClose={close} title={`Edit ${incident.reference}`}>
        {/* Mounted only while open, so it always starts from the current version. */}
        {open ? (
          <IncidentForm incident={incident} sites={sites} members={members} onDone={close} />
        ) : null}
      </Dialog>
    </>
  );
}
