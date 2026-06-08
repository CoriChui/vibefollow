import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _store: Record<string, string> = { 'arm.activeProjectId': 'proj-uuid-1' };
const _localStorageMock = {
  getItem: (key: string): string | null => _store[key] ?? null,
  setItem: (key: string, value: string): void => {
    _store[key] = value;
  },
  removeItem: (key: string): void => {
    delete _store[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_store)) {
      delete _store[k];
    }
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});

vi.mock('@/lib/imports-client', () => ({
  uploadCsv: vi.fn(async () => ({
    id: 'job-1',
    projectId: 'proj-uuid-1',
    status: 'mapping_pending',
    filename: 'users.csv',
    sizeBytes: 100,
    detectedHeaders: ['Email', 'Name'],
    aiMapping: null,
    columnMapping: null,
    fireWelcomeEmails: false,
    rowsTotal: 0,
    rowsCreated: 0,
    rowsUpdated: 0,
    rowsSkipped: 0,
    rowsErrored: 0,
    startedAt: null,
    finishedAt: null,
    errorMessage: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  })),
  cancelImport: vi.fn(async () => undefined),
  confirmImport: vi.fn(async () => ({})),
  getImport: vi.fn(async () => ({})),
  getImportPreview: vi.fn(async () => ({ headers: ['Email', 'Name'], rows: [] })),
  errorCsvUrl: (p: string, j: string) => `/api/projects/${p}/imports/${j}/errors.csv`,
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

// Stub the Stripe hooks so the StripeImportTab (rendered in the hidden Stripe
// tab) doesn't fire real network requests during CSV-path tests.
vi.mock('@/lib/hooks/stripe-connection', () => ({
  useStripeConnection: vi.fn(() => ({ data: { connected: false }, isLoading: false })),
  useConnectStripe: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useDisconnectStripe: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useStripeBackfill: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
}));

const importsClientMock = await import('@/lib/imports-client');
const { Import } = await import('./import');

describe('Import (standalone /projects/import route)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the upload screen with the section header and dropzone', () => {
    render(
      <MemoryRouter initialEntries={['/projects/import']}>
        <Import />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Import users/i)).toBeInTheDocument();
    expect(screen.getByText(/Drop a CSV here/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /choose file/i })).toBeInTheDocument();
  });

  it('shows a no-project warning when activeProjectId is missing', () => {
    _localStorageMock.removeItem('arm.activeProjectId');
    render(
      <MemoryRouter initialEntries={['/projects/import']}>
        <Import />
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/No active project selected/i);
    // Restore for the next test.
    _localStorageMock.setItem('arm.activeProjectId', 'proj-uuid-1');
  });

  it('uploads a CSV and advances to the mapping screen', async () => {
    render(
      <MemoryRouter initialEntries={['/projects/import']}>
        <Import />
      </MemoryRouter>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const csvFile = new File(['Email,Name\na@b.com,Ada\n'], 'users.csv', {
      type: 'text/csv',
    });
    await userEvent.upload(fileInput, csvFile);

    await waitFor(() => {
      expect(screen.getByText('users.csv')).toBeInTheDocument();
    });
    expect(importsClientMock.uploadCsv).toHaveBeenCalledTimes(1);
    // Start-import button visible on mapping screen.
    expect(screen.getByRole('button', { name: /start import/i })).toBeInTheDocument();
  });

  it('confirm flow renders the progress + done screens', async () => {
    (importsClientMock.confirmImport as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'job-1',
      projectId: 'proj-uuid-1',
      status: 'queued',
      filename: 'users.csv',
      sizeBytes: 100,
      detectedHeaders: ['Email', 'Name'],
      aiMapping: null,
      columnMapping: null,
      fireWelcomeEmails: false,
      rowsTotal: 0,
      rowsCreated: 0,
      rowsUpdated: 0,
      rowsSkipped: 0,
      rowsErrored: 0,
      startedAt: null,
      finishedAt: null,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    (importsClientMock.getImport as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'job-1',
      projectId: 'proj-uuid-1',
      status: 'completed',
      filename: 'users.csv',
      sizeBytes: 100,
      detectedHeaders: ['Email', 'Name'],
      aiMapping: null,
      columnMapping: null,
      fireWelcomeEmails: false,
      rowsTotal: 5,
      rowsCreated: 5,
      rowsUpdated: 0,
      rowsSkipped: 0,
      rowsErrored: 0,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    (importsClientMock.uploadCsv as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'job-1',
      projectId: 'proj-uuid-1',
      status: 'mapping_pending',
      filename: 'users.csv',
      sizeBytes: 100,
      detectedHeaders: ['Email', 'Name'],
      aiMapping: {
        email: 'Email',
        external_user_id: null,
        signup_at: null,
        timezone: null,
        first_name: null,
        last_name: null,
        traits: ['Name'],
      },
      columnMapping: null,
      fireWelcomeEmails: false,
      rowsTotal: 0,
      rowsCreated: 0,
      rowsUpdated: 0,
      rowsSkipped: 0,
      rowsErrored: 0,
      startedAt: null,
      finishedAt: null,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    render(
      <MemoryRouter initialEntries={['/projects/import']}>
        <Import />
      </MemoryRouter>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const csvFile = new File(['Email,Name\na@b.com,Ada\n'], 'users.csv', {
      type: 'text/csv',
    });
    await userEvent.upload(fileInput, csvFile);

    await waitFor(() => {
      expect(screen.getByText('users.csv')).toBeInTheDocument();
    });
    await userEvent.click(screen.getByRole('button', { name: /start import/i }));

    await waitFor(
      () => {
        expect(screen.getByText(/Import complete/i)).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
    expect(screen.getByRole('button', { name: /import another/i })).toBeInTheDocument();
  });

  it('completed import with errored rows surfaces a Download error CSV link', async () => {
    (importsClientMock.uploadCsv as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'job-1',
      projectId: 'proj-uuid-1',
      status: 'mapping_pending',
      filename: 'users.csv',
      sizeBytes: 100,
      detectedHeaders: ['Email', 'Name'],
      aiMapping: {
        email: 'Email',
        external_user_id: null,
        signup_at: null,
        timezone: null,
        first_name: null,
        last_name: null,
        traits: ['Name'],
      },
      columnMapping: null,
      fireWelcomeEmails: false,
      rowsTotal: 0,
      rowsCreated: 0,
      rowsUpdated: 0,
      rowsSkipped: 0,
      rowsErrored: 0,
      startedAt: null,
      finishedAt: null,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    (importsClientMock.confirmImport as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'job-1',
      projectId: 'proj-uuid-1',
      status: 'queued',
      filename: 'users.csv',
      sizeBytes: 100,
      detectedHeaders: ['Email', 'Name'],
      aiMapping: null,
      columnMapping: null,
      fireWelcomeEmails: false,
      rowsTotal: 0,
      rowsCreated: 0,
      rowsUpdated: 0,
      rowsSkipped: 0,
      rowsErrored: 0,
      startedAt: null,
      finishedAt: null,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    (importsClientMock.getImport as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'job-1',
      projectId: 'proj-uuid-1',
      status: 'completed',
      filename: 'users.csv',
      sizeBytes: 100,
      detectedHeaders: ['Email', 'Name'],
      aiMapping: null,
      columnMapping: null,
      fireWelcomeEmails: false,
      rowsTotal: 10,
      rowsCreated: 7,
      rowsUpdated: 0,
      rowsSkipped: 0,
      rowsErrored: 3,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    render(
      <MemoryRouter initialEntries={['/projects/import']}>
        <Import />
      </MemoryRouter>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.upload(
      fileInput,
      new File(['Email,Name\na@b.com,Ada\n'], 'users.csv', { type: 'text/csv' }),
    );
    await waitFor(() => {
      expect(screen.getByText('users.csv')).toBeInTheDocument();
    });
    await userEvent.click(screen.getByRole('button', { name: /start import/i }));

    await waitFor(
      () => {
        expect(screen.getByText(/Download error CSV/i)).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
  });
});
