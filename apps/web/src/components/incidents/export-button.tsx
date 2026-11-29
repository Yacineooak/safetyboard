'use client';

import type { ApiSchemas } from '@safetyboard/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ProgressBar } from '@/components/ui/progress';
import { bffClient } from '@/lib/bff-client';
import { ApiProblem, problemMessage, unwrap } from '@/lib/problem';

type ExportRequest = ApiSchemas['ExportIncidents'];
type ExportStatus = ApiSchemas['ExportStatus'];

const STATUS_TEXT: Record<ExportStatus['status'], string> = {
  queued: 'Waiting for the worker…',
  running: 'Building the file…',
  completed: 'Your file is ready.',
  failed: 'The export failed.',
};

/**
 * Exports the current view as CSV. The worker builds the file in the background (ADR-0008):
 * the dialog follows its progress, then offers the download (a presigned link that expires).
 */
export function ExportButton({ filters }: { readonly filters: ExportRequest }) {
  const [open, setOpen] = useState(false);
  const start = useMutation({
    mutationFn: async () =>
      unwrap(await bffClient().POST('/api/v1/exports/incidents', { body: filters })),
  });
  const id = start.data?.id;
  const status = useQuery({
    queryKey: ['export', id],
    enabled: id !== undefined,
    queryFn: async () =>
      unwrap(await bffClient().GET('/api/v1/exports/{id}', { params: { path: { id: id ?? '' } } })),
    refetchInterval: (query) => {
      const state = query.state.data?.status;
      return state === 'completed' || state === 'failed' ? false : 1_000;
    },
  });
  const current = status.data ?? start.data;
  const error = start.error ?? status.error;

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setOpen(true);
          start.reset();
          start.mutate();
        }}
      >
        Export CSV
      </Button>
      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title="Export incidents"
        description="The incidents in the current view, filters included, as a spreadsheet-safe CSV file."
      >
        {error === null ? (
          <div className="flex flex-col gap-3" aria-live="polite">
            <p className="text-sm">
              {current === undefined ? 'Starting…' : STATUS_TEXT[current.status]}
            </p>
            <ProgressBar
              value={current?.status === 'completed' ? 100 : (current?.progress ?? 0)}
              label="Export progress"
            />
            {current?.status === 'completed' && current.url !== undefined ? (
              <p className="text-sm text-text-muted">
                {current.rows ?? 0} incidents
                {current.truncated === true
                  ? ' (the first 10,000; narrow the filters for the rest)'
                  : ''}
                . The link expires in a few minutes.
              </p>
            ) : null}
          </div>
        ) : (
          <Alert tone="danger" title="The export could not run">
            {error instanceof ApiProblem ? problemMessage(error.problem) : 'Please try again.'}
          </Alert>
        )}
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              setOpen(false);
            }}
          >
            Close
          </Button>
          {current?.status === 'completed' && current.url !== undefined ? (
            <a
              href={current.url}
              download={current.filename}
              className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover"
            >
              Download CSV
            </a>
          ) : null}
        </div>
      </Dialog>
    </>
  );
}
