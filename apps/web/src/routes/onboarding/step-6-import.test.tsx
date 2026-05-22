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

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const importsClientMock = await import('@/lib/imports-client');
const useWizardStateMock = await import('@/lib/use-wizard-state');
const { Step6Import } = await import('./step-6-import');

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe('Step6Import', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNavigate.mockReset();
    (useWizardStateMock.useWizardState as ReturnType<typeof vi.fn>).mockReturnValue({
      state: { highestStep: 5 },
      setStep: vi.fn(),
    });
  });

  it('renders the upload screen with the wizard header and the dropzone', () => {
    render(
      <MemoryRouter initialEntries={['/onboarding/import']}>
        <Step6Import />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Step 06 \/ 06 — Bring your users/i)).toBeInTheDocument();
    expect(screen.getByText(/Drop a CSV here/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /choose file/i })).toBeInTheDocument();
    // Skip button always visible on non-done screens.
    expect(screen.getByRole('button', { name: /skip import/i })).toBeInTheDocument();
  });

  it('renders the Back link to the Review step', () => {
    render(
      <MemoryRouter initialEntries={['/onboarding/import']}>
        <Step6Import />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText(/Back to Review/i)).toBeInTheDocument();
  });

  it('Skip navigates to the dashboard when no job is in flight', async () => {
    render(
      <MemoryRouter initialEntries={['/onboarding/import']}>
        <Step6Import />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('button', { name: /skip import/i }));
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/projects/dashboard');
    });
    // No job ever started → cancelImport should NOT be called.
    expect(importsClientMock.cancelImport).not.toHaveBeenCalled();
  });

  it('uploads a CSV via the file picker and advances to the mapping screen', async () => {
    render(
      <MemoryRouter initialEntries={['/onboarding/import']}>
        <Step6Import />
      </MemoryRouter>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    const csvFile = new File(['Email,Name\na@b.com,Ada\n'], 'users.csv', {
      type: 'text/csv',
    });
    await userEvent.upload(fileInput, csvFile);

    await waitFor(() => {
      // Mapping screen rendered → preview headers visible
      expect(screen.getByText(/Review the mapping/i)).toBeInTheDocument();
    });
    expect(screen.getByText('users.csv')).toBeInTheDocument();
    expect(importsClientMock.uploadCsv).toHaveBeenCalledTimes(1);
  });

  it('confirm flow lands on the progress screen and then the done screen', async () => {
    // confirmImport returns a queued job; getImport then returns completed.
    (importsClientMock.confirmImport as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'job-1',
      projectId: 'proj-uuid-1',
      status: 'queued',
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
    // Override the upload mock to return mapping_pending with AI mapping already done.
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
      <MemoryRouter initialEntries={['/onboarding/import']}>
        <Step6Import />
      </MemoryRouter>,
    );

    // Upload step
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const csvFile = new File(['Email,Name\na@b.com,Ada\n'], 'users.csv', {
      type: 'text/csv',
    });
    await userEvent.upload(fileInput, csvFile);

    // Mapping screen
    await waitFor(() => {
      expect(screen.getByText(/Review the mapping/i)).toBeInTheDocument();
    });
    // The Start-import button should be enabled because the AI mapping sets email.
    const startButton = screen.getByRole('button', { name: /start import/i });
    await userEvent.click(startButton);

    // Done screen renders the import-complete chrome once getImport returns
    // a completed status. The progress→done transition happens via the
    // polling effect inside ProgressScreen.
    await waitFor(
      () => {
        expect(screen.getByText(/Continue to dashboard/i)).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
    expect(screen.getByText(/Import complete/i)).toBeInTheDocument();
  });

  it('failed import renders the error message + download-errors link when rows errored', async () => {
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
      <MemoryRouter initialEntries={['/onboarding/import']}>
        <Step6Import />
      </MemoryRouter>,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.upload(
      fileInput,
      new File(['Email,Name\na@b.com,Ada\n'], 'users.csv', { type: 'text/csv' }),
    );
    await waitFor(() => {
      expect(screen.getByText(/Review the mapping/i)).toBeInTheDocument();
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
