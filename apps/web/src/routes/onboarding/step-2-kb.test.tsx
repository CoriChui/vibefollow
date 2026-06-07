import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _store: Record<string, string> = {};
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
// ─────────────────────────────────────────────────────────────────────────────

vi.mock('@/lib/onboarding-client', () => ({
  saveProductFacts: vi.fn(),
  addKbSource: vi.fn(),
  fetchProductFacts: vi.fn(),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/kb-upload-client', () => ({
  uploadAndExtract: vi.fn(),
  commitExtraction: vi.fn(),
}));

// Mutable import-status backing — mutated per-test, read lazily at render so a
// status flip + rerender re-runs the facts-hydration effect.
let mockImportStatus: { data?: { status: string } } = { data: { status: 'ready' } };
vi.mock('@/lib/hooks/import-status', () => ({
  useImportStatus: () => mockImportStatus,
}));

const onboardingClientMock = await import('@/lib/onboarding-client');
const useWizardStateMock = await import('@/lib/use-wizard-state');
const kbUploadClientMock = await import('@/lib/kb-upload-client');
const { Step2Kb } = await import('./step-2-kb');

const preloadedFacts = {
  product_name: 'MyApp',
  value_prop: 'Great value',
  tariffs: [{ name: 'Starter', price: '$9/mo', summary: 'Core features' }],
  features: [
    { name: 'Feature A', summary: 'Does A' },
    { name: 'Feature B', summary: 'Does B' },
  ],
};

function makeWizardHook(productFacts = preloadedFacts) {
  const patchScratch = vi.fn();
  const setStep = vi.fn();
  vi.mocked(useWizardStateMock.useWizardState).mockReturnValue({
    state: { highestStep: 2, scratch: { productFacts } },
    setStep,
    patchScratch,
    reset: vi.fn(),
    refetch: vi.fn().mockResolvedValue(undefined),
    loading: false,
  });
  return { patchScratch, setStep };
}

describe('Step2Kb', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    mockImportStatus = { data: { status: 'ready' } };
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('pre-fills product facts from scratch state', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step2Kb />
      </MemoryRouter>,
    );

    expect((screen.getByLabelText('Product name') as HTMLInputElement).value).toBe('MyApp');
    expect((screen.getByLabelText('Value proposition') as HTMLTextAreaElement).value).toBe(
      'Great value',
    );
  });

  it('hydrates facts from GET /product-facts when scratch has none (the new normal after async import)', async () => {
    // After the async-import change step 1 no longer writes productFacts to
    // scratch, so reaching step 2 with empty scratch is the NORMAL path — the
    // component must fall back to fetchProductFacts and populate the form.
    makeWizardHook({
      product_name: '',
      value_prop: '',
      tariffs: [],
      features: [],
    });
    vi.mocked(onboardingClientMock.fetchProductFacts).mockResolvedValue({ ...preloadedFacts });

    render(
      <MemoryRouter>
        <Step2Kb />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(onboardingClientMock.fetchProductFacts).toHaveBeenCalledWith('proj-1');
    });

    await waitFor(() => {
      expect((screen.getByLabelText('Product name') as HTMLInputElement).value).toBe('MyApp');
      expect((screen.getByLabelText('Value proposition') as HTMLTextAreaElement).value).toBe(
        'Great value',
      );
    });
  });

  it('re-hydrates the form when the import finishes after the founder outran it', async () => {
    // Founder clicks Continue on the reveal while the import is still running:
    // GET /product-facts 404s → empty form. When the import flips to 'ready'
    // seconds later, the hydration effect must re-run and populate the form.
    makeWizardHook({
      product_name: '',
      value_prop: '',
      tariffs: [],
      features: [],
    });
    mockImportStatus = { data: { status: 'running' } };
    vi.mocked(onboardingClientMock.fetchProductFacts).mockResolvedValue(null);

    const { rerender } = render(
      <MemoryRouter>
        <Step2Kb />
      </MemoryRouter>,
    );

    // First attempt while running → 404/null → form stays empty.
    await waitFor(() => {
      expect(onboardingClientMock.fetchProductFacts).toHaveBeenCalledWith('proj-1');
    });
    expect((screen.getByLabelText('Product name') as HTMLInputElement).value).toBe('');

    // Import finishes: status flips to 'ready' and the facts now resolve.
    mockImportStatus = { data: { status: 'ready' } };
    vi.mocked(onboardingClientMock.fetchProductFacts).mockResolvedValue({ ...preloadedFacts });
    rerender(
      <MemoryRouter>
        <Step2Kb />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect((screen.getByLabelText('Product name') as HTMLInputElement).value).toBe('MyApp');
      expect((screen.getByLabelText('Value proposition') as HTMLTextAreaElement).value).toBe(
        'Great value',
      );
    });
  });

  it('calls saveProductFacts and patchScratch on submit', async () => {
    const user = userEvent.setup();
    const { patchScratch, setStep } = makeWizardHook();

    vi.mocked(onboardingClientMock.saveProductFacts).mockResolvedValue({ ...preloadedFacts });

    render(
      <MemoryRouter>
        <Step2Kb />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Save knowledge base and continue'));

    await waitFor(() => {
      expect(onboardingClientMock.saveProductFacts).toHaveBeenCalledWith(
        'proj-1',
        expect.objectContaining({ product_name: 'MyApp' }),
      );
      expect(patchScratch).toHaveBeenCalledWith(
        expect.objectContaining({
          productFacts: expect.objectContaining({ product_name: 'MyApp' }),
        }),
      );
      expect(setStep).toHaveBeenCalledWith(2);
    });
  });

  it('shows error message when saveProductFacts fails', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(onboardingClientMock.saveProductFacts).mockRejectedValue(new Error('Save failed'));

    render(
      <MemoryRouter>
        <Step2Kb />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Save knowledge base and continue'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Save failed');
    });
  });

  it('calls addKbSource when Add button is clicked with a URL', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(onboardingClientMock.addKbSource).mockResolvedValue({
      id: 'src-1',
      projectId: 'proj-1',
      url: 'https://docs.myapp.com',
      status: 'pending',
      createdAt: '2026-01-01T00:00:00Z',
    });

    render(
      <MemoryRouter>
        <Step2Kb />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Knowledge base source URL'), 'https://docs.myapp.com');
    await user.click(screen.getByLabelText('Add knowledge base source'));

    await waitFor(() => {
      expect(onboardingClientMock.addKbSource).toHaveBeenCalledWith(
        'proj-1',
        'https://docs.myapp.com',
      );
    });
  });

  it('shows ExtractionReview after upload, then success row after commit', async () => {
    const user = userEvent.setup();
    const { patchScratch } = makeWizardHook();

    const fakeExtraction = {
      extractionId: 'ext-1',
      filename: 'guide.pdf',
      sections: [
        {
          id: 'sec-0',
          heading: 'Intro',
          preview: 'Introduction text',
          fullText: 'Introduction text',
          tokenCount: 10,
        },
      ],
      totalTokens: 10,
    };

    vi.mocked(kbUploadClientMock.uploadAndExtract).mockResolvedValue(fakeExtraction);
    vi.mocked(kbUploadClientMock.commitExtraction).mockResolvedValue({
      sourcesCreated: 1,
      chunksCreated: 1,
      filename: 'guide.pdf',
    });

    render(
      <MemoryRouter>
        <Step2Kb />
      </MemoryRouter>,
    );

    // Drop zone should be visible initially.
    expect(screen.getByRole('button', { name: /upload document/i })).toBeInTheDocument();

    // Simulate file drop via the hidden file input.
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['%PDF-1.4'], 'guide.pdf', { type: 'application/pdf' });
    await user.upload(fileInput, file);

    // ExtractionReview should appear.
    await waitFor(() => {
      expect(screen.getByText('Intro')).toBeInTheDocument();
    });

    // Click "Commit to KB".
    await user.click(screen.getByRole('button', { name: /commit to kb/i }));

    // Success row should appear in the uploaded list.
    await waitFor(() => {
      expect(screen.getByText('guide.pdf')).toBeInTheDocument();
      expect(screen.getByText(/1 chunks/)).toBeInTheDocument();
    });

    // patchScratch should have been called with the updated uploadedFiles.
    expect(patchScratch).toHaveBeenCalledWith(
      expect.objectContaining({
        uploadedFiles: expect.arrayContaining([
          expect.objectContaining({ filename: 'guide.pdf', chunksCreated: 1 }),
        ]),
      }),
    );
  });
});
