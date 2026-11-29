import type { ApiSchemas } from '@safetyboard/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useToasts } from '@/stores/toast-store';
import {
  api,
  location,
  ok,
  problem,
  renderWithClient,
  resetHarness,
  router,
  upload,
} from '@/test/client-harness';

import { AttachmentsPanel, uploadProblem } from './attachments-panel';
import { ExportButton } from './export-button';
import { IncidentFilterBar } from './incident-filter-bar';
import { IncidentForm } from './incident-form';
import { TransitionButtons } from './transition-buttons';

vi.mock('@/lib/bff-client', async () => (await import('@/test/client-harness')).bffClientModule);
vi.mock('next/navigation', async () => (await import('@/test/client-harness')).navigationModule);

const SITES = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Riverside Warehouse' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'North Assembly Hall' },
];
const INCIDENT: ApiSchemas['IncidentDetail'] = {
  id: '33333333-3333-4333-8333-333333333333',
  reference: 'INC-2026-0042',
  title: 'Pallet fell',
  description: 'No one hurt.',
  severity: 'high',
  status: 'reported',
  site_id: SITES[0]?.id ?? '',
  occurred_at: '2026-11-29T09:30:00.000Z',
  reported_by: '44444444-4444-4444-8444-444444444444',
  assigned_to: null,
  version: 3,
  created_at: '2026-11-29T09:35:00.000Z',
  updated_at: '2026-11-29T09:35:00.000Z',
  closed_at: null,
  open_actions: 0,
  allowed_transitions: ['investigating'],
};

beforeEach(() => {
  resetHarness();
  useToasts.setState({ toasts: [] });
});

const toastTitles = () => useToasts.getState().toasts.map((toast) => toast.title);

describe('IncidentForm', () => {
  it('explains every missing field inline and sends nothing', async () => {
    const user = userEvent.setup();
    renderWithClient(<IncidentForm sites={SITES} />);
    await user.click(screen.getByRole('button', { name: 'Report incident' }));

    expect(screen.getByRole('textbox', { name: /Title/ })).toHaveAccessibleDescription(
      /A title is required\./,
    );
    expect(screen.getByText('A description is required.')).toBeInTheDocument();
    expect(screen.getByText('Choose a site.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Title/ })).toHaveAttribute('aria-invalid', 'true');
    expect(api.POST).not.toHaveBeenCalled();
  });

  it('reports an incident with an Idempotency-Key, then opens it', async () => {
    const user = userEvent.setup();
    api.POST.mockResolvedValue(ok({ ...INCIDENT }, 201));
    renderWithClient(<IncidentForm sites={SITES} />);
    await user.type(screen.getByRole('textbox', { name: /Title/ }), 'Pallet fell');
    await user.type(screen.getByRole('textbox', { name: /Description/ }), 'No one hurt.');
    await user.selectOptions(screen.getByRole('combobox', { name: /Site/ }), SITES[0]?.id ?? '');
    await user.click(screen.getByRole('button', { name: 'Report incident' }));

    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(`/incidents/${INCIDENT.id}`);
    });
    const [path, init] = api.POST.mock.calls[0] ?? [];
    expect(path).toBe('/api/v1/incidents');
    expect(init).toMatchObject({
      body: {
        title: 'Pallet fell',
        description: 'No one hurt.',
        severity: 'medium',
        site_id: SITES[0]?.id,
      },
    });
    const { params } = init as { params: { header: Record<string, string> } };
    expect(params.header['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(toastTitles()).toContain('Reported as INC-2026-0042');
  });

  it("puts the API's field errors on the fields", async () => {
    const user = userEvent.setup();
    api.POST.mockResolvedValue(
      problem(422, 'site_id does not exist', {
        errors: [{ detail: 'That site no longer exists.', pointer: '/site_id', location: 'body' }],
      }),
    );
    renderWithClient(<IncidentForm sites={SITES} />);
    await user.type(screen.getByRole('textbox', { name: /Title/ }), 'x');
    await user.type(screen.getByRole('textbox', { name: /Description/ }), 'y');
    await user.selectOptions(screen.getByRole('combobox', { name: /Site/ }), SITES[1]?.id ?? '');
    await user.click(screen.getByRole('button', { name: 'Report incident' }));

    expect(await screen.findByText('That site no longer exists.')).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('edits only what changed, with the version it read', async () => {
    const user = userEvent.setup();
    const done = vi.fn<() => void>();
    api.PATCH.mockResolvedValue(ok({ ...INCIDENT, severity: 'critical', version: 4 }));
    renderWithClient(
      <IncidentForm
        incident={INCIDENT}
        sites={SITES}
        members={[{ id: INCIDENT.reported_by, name: 'Lukas' }]}
        onDone={done}
      />,
    );
    await user.selectOptions(screen.getByRole('combobox', { name: /Severity/ }), 'critical');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(done).toHaveBeenCalled();
    });
    expect(api.PATCH.mock.calls[0]?.[1]).toEqual({
      params: { path: { id: INCIDENT.id } },
      body: { version: 3, severity: 'critical' },
    });
    expect(router.refresh).toHaveBeenCalled();
  });

  it('closes without a request when nothing changed', async () => {
    const user = userEvent.setup();
    const done = vi.fn<() => void>();
    renderWithClient(<IncidentForm incident={INCIDENT} sites={SITES} members={[]} onDone={done} />);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(done).toHaveBeenCalled();
    });
    expect(api.PATCH).not.toHaveBeenCalled();
  });
});

describe('IncidentFilterBar', () => {
  it('replaces the URL when a filter changes, back on the first page', async () => {
    const user = userEvent.setup();
    location.search = 'severity=high&cursor=abc';
    renderWithClient(<IncidentFilterBar sites={SITES} />);
    expect(screen.getByRole('search', { name: 'Filter incidents' })).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'open');
    expect(router.replace).toHaveBeenLastCalledWith('/incidents?severity=high&status=open', {
      scroll: false,
    });

    await user.selectOptions(screen.getByRole('combobox', { name: 'Severity' }), '');
    expect(router.replace).toHaveBeenLastCalledWith('/incidents', { scroll: false });
  });

  it('searches once typing pauses', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithClient(<IncidentFilterBar sites={SITES} />);
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'rack');
    expect(router.replace).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith('/incidents?q=rack', { scroll: false });
    vi.useRealTimers();
  });
});

describe('TransitionButtons', () => {
  it('offers only the moves the API allows, and sends the version', async () => {
    const user = userEvent.setup();
    api.POST.mockResolvedValue(ok({ ...INCIDENT, status: 'investigating' }));
    renderWithClient(
      <TransitionButtons incidentId={INCIDENT.id} version={3} allowed={['investigating']} />,
    );
    expect(screen.getAllByRole('button')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Start investigation' }));
    await waitFor(() => {
      expect(toastTitles()).toContain('Moved to Investigating');
    });
    expect(api.POST.mock.calls[0]?.[1]).toEqual({
      params: { path: { id: INCIDENT.id } },
      body: { to: 'investigating', version: 3 },
    });
  });

  it('asks before closing, and does nothing on cancel', async () => {
    const user = userEvent.setup();
    renderWithClient(
      <TransitionButtons incidentId={INCIDENT.id} version={7} allowed={['closed']} />,
    );
    await user.click(screen.getByRole('button', { name: 'Close incident' }));
    const dialog = screen.getByRole('dialog', { name: 'Close incident?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.POST).not.toHaveBeenCalled();
  });

  it('reloads on a conflict, telling the user why', async () => {
    const user = userEvent.setup();
    api.POST.mockResolvedValue(problem(409, 'The incident changed since you read it.'));
    renderWithClient(
      <TransitionButtons incidentId={INCIDENT.id} version={3} allowed={['investigating']} />,
    );
    await user.click(screen.getByRole('button', { name: 'Start investigation' }));
    await waitFor(() => {
      expect(router.refresh).toHaveBeenCalled();
    });
    expect(useToasts.getState().toasts[0]).toMatchObject({
      tone: 'danger',
      title: 'Could not change the status',
      description: 'The incident changed since you read it.',
    });
  });

  it('renders nothing without moves', () => {
    const { container } = renderWithClient(
      <TransitionButtons incidentId="x" version={1} allowed={[]} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('ExportButton', () => {
  it('follows the export to its download link', async () => {
    const user = userEvent.setup();
    api.POST.mockResolvedValue(ok({ id: 'export-1', status: 'queued', progress: 0 }, 202));
    api.GET.mockResolvedValue(
      ok({
        id: 'export-1',
        status: 'completed',
        progress: 100,
        rows: 12,
        truncated: false,
        filename: 'incidents.csv',
        url: 'http://storage.test/x.csv',
      }),
    );
    renderWithClient(<ExportButton filters={{ status: ['closed'] }} />);
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));

    expect(await screen.findByRole('link', { name: 'Download CSV' })).toHaveAttribute(
      'href',
      'http://storage.test/x.csv',
    );
    expect(screen.getByRole('progressbar', { name: 'Export progress' })).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
    expect(screen.getByText(/12 incidents/)).toBeInTheDocument();
    expect(api.POST.mock.calls[0]?.[1]).toEqual({ body: { status: ['closed'] } });
  });

  it('explains a refused export', async () => {
    const user = userEvent.setup();
    api.POST.mockResolvedValue(problem(429, 'Too many exports; try again in a minute.'));
    renderWithClient(<ExportButton filters={{}} />);
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many exports; try again in a minute.',
    );
  });
});

describe('AttachmentsPanel', () => {
  const attachment: ApiSchemas['Attachment'] = {
    id: '55555555-5555-4555-8555-555555555555',
    incident_id: INCIDENT.id,
    filename: 'rack.jpg',
    content_type: 'image/jpeg',
    size_bytes: 839_680,
    uploaded_by: INCIDENT.reported_by,
    created_at: '2026-11-29T10:00:00.000Z',
  };

  it('checks files the way the API does', () => {
    expect(uploadProblem({ name: 'rack.jpg', size: 10, type: 'image/jpeg' })).toBeUndefined();
    expect(uploadProblem({ name: 'scan.pdf', size: 10, type: '' })).toBeUndefined();
    expect(uploadProblem({ name: 'empty.png', size: 0, type: 'image/png' })).toBe(
      'The file is empty.',
    );
    expect(uploadProblem({ name: 'big.png', size: 11 * 1_024 * 1_024, type: 'image/png' })).toMatch(
      /limit is 10 MB/,
    );
    expect(uploadProblem({ name: 'run.exe', size: 10, type: 'application/x-msdownload' })).toMatch(
      /PNG, JPEG and PDF/,
    );
    expect(uploadProblem({ name: 'photo.png', size: 10, type: 'text/html' })).toMatch(
      /PNG, JPEG and PDF/,
    );
  });

  it('lists files with their size and uploader', () => {
    renderWithClient(
      <AttachmentsPanel
        incidentId={INCIDENT.id}
        attachments={[attachment]}
        uploaderName={{ [INCIDENT.reported_by]: 'Lukas Brandt' }}
        canUpload={false}
      />,
    );
    expect(screen.getByText('rack.jpg')).toBeInTheDocument();
    expect(screen.getByText(/JPEG image · 820 KB · Lukas Brandt/)).toBeInTheDocument();
    expect(screen.queryByText('Attach a file')).not.toBeInTheDocument();
  });

  it('uploads an accepted file and refuses one that is too large, before sending it', async () => {
    const user = userEvent.setup({ applyAccept: false });
    upload.mockResolvedValue(new Response('{}', { status: 201 }));
    renderWithClient(
      <AttachmentsPanel incidentId={INCIDENT.id} attachments={[]} uploaderName={{}} canUpload />,
    );
    const input = screen.getByLabelText('Attach a file');

    await user.upload(
      input,
      new File([new Uint8Array(1_024 * 1_024 * 11)], 'huge.png', { type: 'image/png' }),
    );
    expect(upload).not.toHaveBeenCalled();
    expect(toastTitles()).toContain('Could not attach huge.png');

    await user.upload(input, new File(['%PDF-1.7'], 'report.pdf', { type: 'application/pdf' }));
    await waitFor(() => {
      expect(toastTitles()).toContain('Attached report.pdf');
    });
    const [path, form] = upload.mock.calls[0] ?? [];
    expect(path).toBe(`/api/v1/incidents/${INCIDENT.id}/attachments`);
    expect((form?.get('file') as File).name).toBe('report.pdf');
    expect(router.refresh).toHaveBeenCalled();
  });

  it("shows the API's reason when an upload is refused", async () => {
    const user = userEvent.setup();
    upload.mockResolvedValue(
      Response.json(
        {
          type: 'x',
          title: 'Unsupported',
          status: 415,
          detail: 'The file content is not a PNG, JPEG or PDF.',
          request_id: 'r',
        },
        { status: 415 },
      ),
    );
    renderWithClient(
      <AttachmentsPanel incidentId={INCIDENT.id} attachments={[]} uploaderName={{}} canUpload />,
    );
    await user.upload(
      screen.getByLabelText('Attach a file'),
      new File(['x'], 'fake.png', { type: 'image/png' }),
    );
    await waitFor(() => {
      expect(useToasts.getState().toasts.at(-1)).toMatchObject({
        title: 'Could not attach fake.png',
        description: 'The file content is not a PNG, JPEG or PDF.',
      });
    });
  });

  it('downloads through a fresh presigned link', async () => {
    const user = userEvent.setup();
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal('location', { assign });
    api.GET.mockResolvedValue(
      ok({ url: 'http://storage.test/rack.jpg?sig=1', expires_at: '2026-11-29T10:05:00Z' }),
    );
    renderWithClient(
      <AttachmentsPanel
        incidentId={INCIDENT.id}
        attachments={[attachment]}
        uploaderName={{}}
        canUpload={false}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Download rack.jpg' }));
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('http://storage.test/rack.jpg?sig=1');
    });
    vi.unstubAllGlobals();
  });
});
