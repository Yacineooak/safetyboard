'use client';

import type { ApiSchemas } from '@safetyboard/shared';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Spinner } from '@/components/ui/progress';
import { bffClient, bffUpload } from '@/lib/bff-client';
import { formatBytes, formatDate } from '@/lib/format';
import { ApiProblem, asProblem, problemMessage, unwrap } from '@/lib/problem';
import { toast } from '@/stores/toast-store';

type Attachment = ApiSchemas['Attachment'];

export const MAX_UPLOAD_BYTES = 10 * 1_024 * 1_024;
const ACCEPTED = ['image/png', 'image/jpeg', 'application/pdf'] as const;
const EXTENSIONS = /\.(png|jpe?g|pdf)$/i;

/**
 * Checks a file before uploading it, with the API's rules: PNG, JPEG or PDF, at most 10 MiB.
 * The API sniffs the content again; this only spares a pointless upload.
 */
export function uploadProblem(file: {
  readonly name: string;
  readonly size: number;
  readonly type: string;
}): string | undefined {
  if (file.size === 0) return 'The file is empty.';
  if (file.size > MAX_UPLOAD_BYTES)
    return `The file is ${formatBytes(file.size)}; the limit is 10 MB.`;
  if (
    !EXTENSIONS.test(file.name) ||
    (file.type !== '' && !(ACCEPTED as readonly string[]).includes(file.type))
  ) {
    return 'Only PNG, JPEG and PDF files can be attached.';
  }
  return undefined;
}

const TYPE_LABEL: Record<Attachment['content_type'], string> = {
  'image/png': 'PNG image',
  'image/jpeg': 'JPEG image',
  'application/pdf': 'PDF',
};

/** Evidence files: listed, downloaded through short-lived links, and uploaded by editors. */
export function AttachmentsPanel({
  incidentId,
  attachments,
  uploaderName,
  canUpload,
}: {
  readonly incidentId: string;
  readonly attachments: readonly Attachment[];
  readonly uploaderName: Readonly<Record<string, string>>;
  readonly canUpload: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [uploading, setUploading] = useState(false);
  const [downloading, setDownloading] = useState<string | undefined>();

  async function upload(file: File) {
    const problem = uploadProblem(file);
    if (problem !== undefined) {
      toast('danger', `Could not attach ${file.name}`, problem);
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.set('file', file);
      const response = await bffUpload(`/api/v1/incidents/${incidentId}/attachments`, form);
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => undefined);
        throw new ApiProblem(asProblem(body, response.status));
      }
      toast('success', `Attached ${file.name}`);
      router.refresh();
    } catch (error) {
      toast(
        'danger',
        `Could not attach ${file.name}`,
        error instanceof ApiProblem ? problemMessage(error.problem) : undefined,
      );
    } finally {
      setUploading(false);
      if (input.current !== null) input.current.value = '';
    }
  }

  async function download(attachment: Attachment) {
    setDownloading(attachment.id);
    try {
      const { url } = unwrap(
        await bffClient().GET('/api/v1/attachments/{id}/download', {
          params: { path: { id: attachment.id } },
        }),
      );
      // A presigned, expiring link on the storage origin that forces a download.
      window.location.assign(url);
    } catch (error) {
      toast(
        'danger',
        'Could not download the file',
        error instanceof ApiProblem ? problemMessage(error.problem) : undefined,
      );
    } finally {
      setDownloading(undefined);
    }
  }

  return (
    <section
      aria-labelledby="attachments-heading"
      className="rounded-lg border border-border bg-surface p-5 shadow-sm"
    >
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="attachments-heading" className="text-base font-semibold">
          Attachments
        </h2>
        {canUpload ? (
          <div className="flex items-center gap-2">
            {uploading ? <Spinner label="Uploading" /> : null}
            <input
              ref={input}
              type="file"
              accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf"
              className="sr-only"
              id={`${hintId}-input`}
              aria-describedby={hintId}
              disabled={uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file !== undefined) void upload(file);
              }}
            />
            <label
              htmlFor={`${hintId}-input`}
              className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border-strong bg-surface px-3 text-sm font-medium hover:bg-sunken has-[:focus-visible]:outline-2"
            >
              {uploading ? 'Uploading…' : 'Attach a file'}
            </label>
          </div>
        ) : null}
      </header>
      {canUpload ? (
        <p id={hintId} className="-mt-2 mb-3 text-xs text-text-muted">
          PNG, JPEG or PDF, up to 10 MB.
        </p>
      ) : null}
      {attachments.length === 0 ? (
        <EmptyState title="No files attached" illustration="files">
          {canUpload ? 'Photos of the scene or reports help whoever investigates.' : undefined}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {attachments.map((attachment) => (
            <li key={attachment.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium" title={attachment.filename}>
                  {attachment.filename}
                </p>
                <p className="text-xs text-text-muted">
                  {TYPE_LABEL[attachment.content_type]} · {formatBytes(attachment.size_bytes)} ·{' '}
                  {uploaderName[attachment.uploaded_by] ?? 'Former member'},{' '}
                  <time dateTime={attachment.created_at}>{formatDate(attachment.created_at)}</time>
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={downloading === attachment.id}
                aria-label={`Download ${attachment.filename}`}
                onClick={() => {
                  void download(attachment);
                }}
              >
                {downloading === attachment.id ? 'Opening…' : 'Download'}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
