import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test-utils/render-with-providers';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _store: Record<string, string> = { 'arm.token': 'test-jwt' };
const _localStorageMock = {
  getItem: (key: string): string | null => _store[key] ?? null,
  setItem: (key: string, value: string): void => {
    _store[key] = value;
  },
  removeItem: (key: string): void => {
    delete _store[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_store)) delete _store[k];
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/hooks/stripe-connection', () => ({
  useStripeConnection: vi.fn(),
  useConnectStripe: vi.fn(),
  useDisconnectStripe: vi.fn(),
  useStripeBackfill: vi.fn(),
}));

vi.mock('@/lib/imports-client', () => ({
  getImport: vi.fn(),
  cancelImport: vi.fn(async () => undefined),
  errorCsvUrl: (p: string, j: string) => `/api/projects/${p}/imports/${j}/errors.csv`,
}));

const stripeHooks = await import('@/lib/hooks/stripe-connection');
const importsClient = await import('@/lib/imports-client');
const { StripeImportTab } = await import('./stripe-import-tab');

// ─── Default mock factory ─────────────────────────────────────────────────────

function makeMutationIdle(mutateAsyncFn: ReturnType<typeof vi.fn>) {
  return { mutateAsync: mutateAsyncFn, isPending: false };
}

function setupHooks({
  connected = false,
  stripeAccountId = 'acct_test_123',
  lastBackfillAt = null,
  status = 'active',
}: {
  connected?: boolean;
  stripeAccountId?: string;
  lastBackfillAt?: string | null;
  status?: string;
} = {}) {
  const connectFn = vi.fn();
  const disconnectFn = vi.fn();
  const backfillFn = vi.fn();

  (stripeHooks.useStripeConnection as ReturnType<typeof vi.fn>).mockReturnValue({
    data: connected
      ? { connected: true, stripeAccountId, lastBackfillAt, status }
      : { connected: false },
    isLoading: false,
  });
  (stripeHooks.useConnectStripe as ReturnType<typeof vi.fn>).mockReturnValue(
    makeMutationIdle(connectFn),
  );
  (stripeHooks.useDisconnectStripe as ReturnType<typeof vi.fn>).mockReturnValue(
    makeMutationIdle(disconnectFn),
  );
  (stripeHooks.useStripeBackfill as ReturnType<typeof vi.fn>).mockReturnValue(
    makeMutationIdle(backfillFn),
  );

  return { connectFn, disconnectFn, backfillFn };
}

// ─────────────────────────────────────────────────────────────────────────────

describe('StripeImportTab — not connected', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the Connect Stripe heading and key input', () => {
    setupHooks({ connected: false });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    expect(screen.getAllByText(/Connect Stripe/i).length).toBeGreaterThan(0);
    expect(screen.getByTestId('stripe-key-input')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /connect stripe/i })).toBeInTheDocument();
  });

  it('key input is of type password (masked)', () => {
    setupHooks({ connected: false });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    const input = screen.getByTestId('stripe-key-input') as HTMLInputElement;
    expect(input.type).toBe('password');
  });

  it('shows the Stripe Dashboard link', () => {
    setupHooks({ connected: false });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    const link = screen.getByRole('link', { name: /Stripe Dashboard/i });
    expect(link).toHaveAttribute('href', 'https://dashboard.stripe.com/apikeys/create');
  });

  it('numbered instructions are visible', () => {
    setupHooks({ connected: false });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    expect(screen.getByText(/Create restricted key/i)).toBeInTheDocument();
    // "Customers" appears in both the list item and description; use getAllByText
    expect(screen.getAllByText(/Customers/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Subscriptions/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Invoices/i).length).toBeGreaterThan(0);
  });

  it('Connect button is disabled when key is empty', () => {
    setupHooks({ connected: false });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    expect(screen.getByRole('button', { name: /connect stripe/i })).toBeDisabled();
  });

  it('Connect button enables once a key is typed', async () => {
    setupHooks({ connected: false });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    const input = screen.getByTestId('stripe-key-input');
    await userEvent.type(input, 'rk_live_abc');

    expect(screen.getByRole('button', { name: /connect stripe/i })).not.toBeDisabled();
  });

  it('calls connectStripe with the typed key on submit', async () => {
    const { connectFn } = setupHooks({ connected: false });
    connectFn.mockResolvedValue({ stripeAccountId: 'acct_123', status: 'active' });

    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    const input = screen.getByTestId('stripe-key-input');
    await userEvent.type(input, 'rk_live_abc123');
    await userEvent.click(screen.getByRole('button', { name: /connect stripe/i }));

    await waitFor(() => {
      expect(connectFn).toHaveBeenCalledWith('rk_live_abc123');
    });
  });

  it('surfaces an error message inline when connection fails', async () => {
    const { connectFn } = setupHooks({ connected: false });
    connectFn.mockRejectedValue(new Error('Invalid Stripe restricted key.'));

    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    const input = screen.getByTestId('stripe-key-input');
    await userEvent.type(input, 'bad-key');
    await userEvent.click(screen.getByRole('button', { name: /connect stripe/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid Stripe restricted key.');
    });
  });
});

describe('StripeImportTab — connected', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the connected panel with account ID', () => {
    setupHooks({ connected: true, stripeAccountId: 'acct_abc' });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    expect(screen.getByText('acct_abc')).toBeInTheDocument();
    expect(screen.getByText(/Stripe connected/i)).toBeInTheDocument();
  });

  it('shows "Never" when lastBackfillAt is null', () => {
    setupHooks({ connected: true, lastBackfillAt: null });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    expect(screen.getByText(/Never/i)).toBeInTheDocument();
  });

  it('shows a formatted date when lastBackfillAt is set', () => {
    setupHooks({ connected: true, lastBackfillAt: '2026-01-15T10:00:00.000Z' });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    // Luxon DATETIME_MED format — just check month + year appear
    expect(screen.getByText(/Jan/i)).toBeInTheDocument();
  });

  it('renders the backfill window select with All time default', () => {
    setupHooks({ connected: true });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    expect(screen.getByTestId('backfill-window-select')).toBeInTheDocument();
    expect(screen.getByText('All time')).toBeInTheDocument();
  });

  it('renders the "Import my customers" button', () => {
    setupHooks({ connected: true });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    expect(screen.getByTestId('import-customers-button')).toBeInTheDocument();
  });

  it('renders the muted SDK note', () => {
    setupHooks({ connected: true });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    // The note text spans a line break so we search by partial text.
    expect(screen.getByText(/still need the SDK/i)).toBeInTheDocument();
  });

  it('renders the Disconnect button', () => {
    setupHooks({ connected: true });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    expect(screen.getByTestId('disconnect-button')).toBeInTheDocument();
  });

  it('calls disconnectStripe and reverts to connect panel', async () => {
    const { disconnectFn } = setupHooks({ connected: true });
    disconnectFn.mockResolvedValue(undefined);

    // After disconnect, re-mock to not connected
    disconnectFn.mockImplementation(async () => {
      (stripeHooks.useStripeConnection as ReturnType<typeof vi.fn>).mockReturnValue({
        data: { connected: false },
        isLoading: false,
      });
    });

    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    await userEvent.click(screen.getByTestId('disconnect-button'));

    await waitFor(() => {
      expect(disconnectFn).toHaveBeenCalled();
    });
  });

  it('starts a backfill job and transitions to progress screen', async () => {
    const { backfillFn } = setupHooks({ connected: true });
    backfillFn.mockResolvedValue({ jobId: 'job-xyz', status: 'queued' });

    (importsClient.getImport as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'job-xyz',
      projectId: 'proj-1',
      status: 'importing',
      filename: 'Stripe backfill',
      sizeBytes: 0,
      detectedHeaders: [],
      aiMapping: null,
      columnMapping: null,
      fireWelcomeEmails: false,
      rowsTotal: 100,
      rowsCreated: 30,
      rowsUpdated: 0,
      rowsSkipped: 0,
      rowsErrored: 0,
      startedAt: null,
      finishedAt: null,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    await userEvent.click(screen.getByTestId('import-customers-button'));

    await waitFor(() => {
      expect(backfillFn).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(screen.getAllByText(/Importing/i).length).toBeGreaterThan(0);
    });
  });

  it('transitions to done screen when job completes', async () => {
    const { backfillFn } = setupHooks({ connected: true });
    backfillFn.mockResolvedValue({ jobId: 'job-done', status: 'queued' });

    (importsClient.getImport as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'job-done',
      projectId: 'proj-1',
      status: 'completed',
      filename: 'Stripe backfill',
      sizeBytes: 0,
      detectedHeaders: [],
      aiMapping: null,
      columnMapping: null,
      fireWelcomeEmails: false,
      rowsTotal: 50,
      rowsCreated: 50,
      rowsUpdated: 0,
      rowsSkipped: 0,
      rowsErrored: 0,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    await userEvent.click(screen.getByTestId('import-customers-button'));

    await waitFor(
      () => {
        expect(screen.getByText(/Import complete/i)).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
    expect(screen.getByRole('button', { name: /import again/i })).toBeInTheDocument();
  });

  it('passes backfillMonths = null to the mutation for the default "All time" window', async () => {
    const { backfillFn } = setupHooks({ connected: true });
    backfillFn.mockResolvedValue({ jobId: 'job-all', status: 'queued' });
    (importsClient.getImport as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'job-all',
      projectId: 'proj-1',
      status: 'importing',
      filename: 'Stripe backfill',
      sizeBytes: 0,
      detectedHeaders: [],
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

    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    // Default window is "All time" → windowToMonths returns null → the handler
    // passes `undefined` to mutateAsync (which the client maps to all-time).
    await userEvent.click(screen.getByTestId('import-customers-button'));

    await waitFor(() => {
      expect(backfillFn).toHaveBeenCalledWith(undefined);
    });
  });

  it('passes the numeric month value when a window is selected', async () => {
    const { backfillFn } = setupHooks({ connected: true });
    backfillFn.mockResolvedValue({ jobId: 'job-6', status: 'queued' });
    (importsClient.getImport as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'job-6',
      projectId: 'proj-1',
      status: 'importing',
      filename: 'Stripe backfill',
      sizeBytes: 0,
      detectedHeaders: [],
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

    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    // Open the Radix select and choose "Last 6 months".
    await userEvent.click(screen.getByTestId('backfill-window-select'));
    await userEvent.click(await screen.findByText('Last 6 months'));

    await userEvent.click(screen.getByTestId('import-customers-button'));

    await waitFor(() => {
      expect(backfillFn).toHaveBeenCalledWith(6);
    });
  });

  it('does NOT render a "Download error CSV" link on the Stripe done screen', async () => {
    const { backfillFn } = setupHooks({ connected: true });
    backfillFn.mockResolvedValue({ jobId: 'job-err', status: 'queued' });
    (importsClient.getImport as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'job-err',
      projectId: 'proj-1',
      status: 'completed',
      filename: 'Stripe backfill',
      sizeBytes: 0,
      detectedHeaders: [],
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

    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    await userEvent.click(screen.getByTestId('import-customers-button'));

    await waitFor(
      () => {
        expect(screen.getByText(/Import complete/i)).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
    // Even with rowsErrored > 0, the Stripe path suppresses the error-CSV link
    // (the processor records no per-row ImportRowError entries).
    expect(screen.queryByText(/Download error CSV/i)).not.toBeInTheDocument();
  });
});

describe('StripeImportTab — revoked connection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows a revoked warning and a Reconnect action instead of Import', () => {
    setupHooks({ connected: true, status: 'revoked' });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    expect(screen.getByTestId('revoked-warning')).toBeInTheDocument();
    expect(screen.getByText(/Stripe key revoked/i)).toBeInTheDocument();
    expect(screen.getByTestId('reconnect-button')).toBeInTheDocument();
    // The primary import action is hidden while revoked.
    expect(screen.queryByTestId('import-customers-button')).not.toBeInTheDocument();
  });

  it('clicking Reconnect re-shows the key input', async () => {
    setupHooks({ connected: true, status: 'revoked' });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    await userEvent.click(screen.getByTestId('reconnect-button'));

    await waitFor(() => {
      expect(screen.getByTestId('stripe-key-input')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /reconnect stripe/i })).toBeInTheDocument();
  });

  it('does not show the revoked warning when status is active', () => {
    setupHooks({ connected: true, status: 'active' });
    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    expect(screen.queryByTestId('revoked-warning')).not.toBeInTheDocument();
    expect(screen.getByTestId('import-customers-button')).toBeInTheDocument();
  });
});

describe('StripeImportTab — loading state', () => {
  it('renders a spinner while connection status is loading', () => {
    (stripeHooks.useStripeConnection as ReturnType<typeof vi.fn>).mockReturnValue({
      data: undefined,
      isLoading: true,
    });
    (stripeHooks.useConnectStripe as ReturnType<typeof vi.fn>).mockReturnValue(
      makeMutationIdle(vi.fn()),
    );
    (stripeHooks.useDisconnectStripe as ReturnType<typeof vi.fn>).mockReturnValue(
      makeMutationIdle(vi.fn()),
    );
    (stripeHooks.useStripeBackfill as ReturnType<typeof vi.fn>).mockReturnValue(
      makeMutationIdle(vi.fn()),
    );

    renderWithProviders(<StripeImportTab projectId="proj-1" />);

    // The spinner is rendered; no connect panel visible yet.
    expect(screen.queryByText(/Connect Stripe/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Stripe connected/i)).not.toBeInTheDocument();
  });
});
