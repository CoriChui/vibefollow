import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/kb-upload-client', () => ({
  commitExtraction: vi.fn(),
}));

// localStorage shim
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

// ── Imports (after mocks) ─────────────────────────────────────────────────────

const { commitExtraction } = await import('@/lib/kb-upload-client');
const { ExtractionReview } = await import('./extraction-review');

// ── Fixtures ──────────────────────────────────────────────────────────────────

const MOCK_EXTRACTION = {
  extractionId: 'ext-1',
  filename: 'guide.pdf',
  sections: [
    {
      id: 'sec-0',
      heading: 'Pricing',
      preview: 'Our pricing tiers start at $9/mo.',
      fullText: 'Our pricing tiers start at $9/mo. Full details here.',
      tokenCount: 412,
    },
    {
      id: 'sec-1',
      heading: 'Features',
      preview: 'We offer collaboration, analytics, and integrations.',
      fullText: 'We offer collaboration, analytics, and integrations. More info.',
      tokenCount: 350,
    },
    {
      id: 'sec-2',
      heading: 'Support',
      preview: '24/7 support via chat and email.',
      fullText: '24/7 support via chat and email. SLA details.',
      tokenCount: 280,
    },
  ],
  totalTokens: 1042,
};

const MOCK_COMMIT_RESULT = {
  sourcesCreated: 1,
  chunksCreated: 3,
  filename: 'guide.pdf',
};

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('ExtractionReview', () => {
  const onCommitted = vi.fn();
  const onCancel = vi.fn();

  function renderReview() {
    return render(
      <ExtractionReview
        extraction={MOCK_EXTRACTION}
        projectId="proj-1"
        onCommitted={onCommitted}
        onCancel={onCancel}
      />,
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders all sections checked by default', () => {
    renderReview();

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(3);
    for (const cb of checkboxes) {
      expect(cb).toBeChecked();
    }
  });

  it('shows the correct section count in the footer (3 of 3 selected)', () => {
    renderReview();
    const summary = screen.getByTestId('selection-summary');
    expect(summary).toHaveTextContent('3 of 3 sections selected');
  });

  it('updates the selected count when a section is unchecked', async () => {
    const user = userEvent.setup();
    renderReview();

    // Uncheck "Pricing" section
    const pricingCheckbox = screen.getByRole('checkbox', { name: /pricing/i });
    await user.click(pricingCheckbox);

    expect(pricingCheckbox).not.toBeChecked();
    const summary = screen.getByTestId('selection-summary');
    expect(summary).toHaveTextContent('2 of 3 sections selected');
  });

  it('calls commitExtraction with only selected section IDs on Commit click', async () => {
    vi.mocked(commitExtraction).mockResolvedValue(MOCK_COMMIT_RESULT);
    const user = userEvent.setup();
    renderReview();

    // Uncheck "Features" (sec-1)
    const featuresCheckbox = screen.getByRole('checkbox', { name: /features/i });
    await user.click(featuresCheckbox);

    await user.click(screen.getByRole('button', { name: /commit to kb/i }));

    await waitFor(() => {
      expect(commitExtraction).toHaveBeenCalledWith('proj-1', 'ext-1', ['sec-0', 'sec-2']);
    });
  });

  it('calls onCommitted with the result after a successful commit', async () => {
    vi.mocked(commitExtraction).mockResolvedValue(MOCK_COMMIT_RESULT);
    const user = userEvent.setup();
    renderReview();

    await user.click(screen.getByRole('button', { name: /commit to kb/i }));

    await waitFor(() => {
      expect(onCommitted).toHaveBeenCalledWith(MOCK_COMMIT_RESULT);
    });
  });

  it('renders a rust error banner when commitExtraction rejects', async () => {
    vi.mocked(commitExtraction).mockRejectedValue(new Error('Extraction expired'));
    const user = userEvent.setup();
    renderReview();

    await user.click(screen.getByRole('button', { name: /commit to kb/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Extraction expired');
    });

    expect(onCommitted).not.toHaveBeenCalled();
  });

  it('disables the Commit button when no sections are selected', async () => {
    const user = userEvent.setup();
    renderReview();

    // Uncheck all sections
    const checkboxes = screen.getAllByRole('checkbox');
    for (const cb of checkboxes) {
      await user.click(cb);
    }

    const commitBtn = screen.getByRole('button', { name: /commit to kb/i });
    expect(commitBtn).toBeDisabled();
  });

  it('calls onCancel when Cancel button is clicked', async () => {
    const user = userEvent.setup();
    renderReview();

    await user.click(screen.getByRole('button', { name: /cancel/i }));

    expect(onCancel).toHaveBeenCalled();
  });

  it('renders section headings and token counts', () => {
    renderReview();

    expect(screen.getByText('Pricing')).toBeInTheDocument();
    expect(screen.getByText('Features')).toBeInTheDocument();
    expect(screen.getByText('Support')).toBeInTheDocument();
    expect(screen.getByText(/412/)).toBeInTheDocument();
  });

  it('toggles full text expansion when Show full text is clicked', async () => {
    const user = userEvent.setup();
    renderReview();

    // Initially full text block is not visible
    expect(
      screen.queryByText('Our pricing tiers start at $9/mo. Full details here.'),
    ).not.toBeInTheDocument();

    const toggleBtn = screen.getAllByRole('button', { name: /show full text/i })[0];
    await user.click(toggleBtn!);

    expect(
      screen.getByText('Our pricing tiers start at $9/mo. Full details here.'),
    ).toBeInTheDocument();
  });

  it('shows the filename in the header', () => {
    renderReview();
    // Eyebrow contains "guide.pdf"
    expect(screen.getByText(/guide\.pdf/i)).toBeInTheDocument();
  });

  it('passes all section IDs when all are selected', async () => {
    vi.mocked(commitExtraction).mockResolvedValue(MOCK_COMMIT_RESULT);
    const user = userEvent.setup();
    renderReview();

    await user.click(screen.getByRole('button', { name: /commit to kb/i }));

    await waitFor(() => {
      expect(commitExtraction).toHaveBeenCalledWith(
        'proj-1',
        'ext-1',
        expect.arrayContaining(['sec-0', 'sec-1', 'sec-2']),
      );
    });
  });
});

// Silence missing `within` import warning — it's imported but serves a future assertion pattern
void within;
