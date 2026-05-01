import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/kb-upload-client', () => ({
  uploadAndExtract: vi.fn(),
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

const { uploadAndExtract } = await import('@/lib/kb-upload-client');
const { DocumentUpload } = await import('./document-upload');

// ── Fixtures ──────────────────────────────────────────────────────────────────

const MOCK_EXTRACTION = {
  extractionId: 'ext-1',
  filename: 'guide.pdf',
  sections: [
    {
      id: 'sec-0',
      heading: 'Introduction',
      preview: 'This is the intro.',
      fullText: 'This is the intro. Full text here.',
      tokenCount: 42,
    },
  ],
  totalTokens: 42,
};

function makeFile(name: string, sizeBytes: number, type = 'application/pdf'): File {
  // Create a blob of the specified size to satisfy file.size checks
  const content = new Uint8Array(sizeBytes);
  return new File([content], name, { type });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('DocumentUpload', () => {
  const onExtracted = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders the drop zone with upload instructions', () => {
    render(<DocumentUpload projectId="proj-1" onExtracted={onExtracted} />);

    expect(screen.getByText('Drop a PDF, DOCX, TXT, or MD')).toBeInTheDocument();
    expect(screen.getByText('or click to browse')).toBeInTheDocument();
  });

  it('shows a rust error for a file that exceeds 25 MB', async () => {
    const user = userEvent.setup();
    render(<DocumentUpload projectId="proj-1" onExtracted={onExtracted} />);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const bigFile = makeFile('huge.pdf', 26 * 1024 * 1024);
    await user.upload(input, bigFile);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('File too large (max 25 MB)');
    });

    expect(uploadAndExtract).not.toHaveBeenCalled();
  });

  it('shows a rust error for an invalid file extension (.xlsx)', async () => {
    render(<DocumentUpload projectId="proj-1" onExtracted={onExtracted} />);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const badFile = makeFile('data.xlsx', 1024, 'application/vnd.ms-excel');

    // Use fireEvent.change to bypass the accept attribute restriction in JSDOM
    // (userEvent.upload respects accept and silently drops disallowed files)
    Object.defineProperty(input, 'files', {
      value: { 0: badFile, length: 1, item: () => badFile },
      configurable: true,
    });
    fireEvent.change(input);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Wrong format — only PDF, DOCX, TXT, and MD',
      );
    });

    expect(uploadAndExtract).not.toHaveBeenCalled();
  });

  it('calls onExtracted with the result when a valid PDF is uploaded', async () => {
    vi.mocked(uploadAndExtract).mockResolvedValue(MOCK_EXTRACTION);
    const user = userEvent.setup();
    render(<DocumentUpload projectId="proj-1" onExtracted={onExtracted} />);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const validFile = makeFile('guide.pdf', 1024);
    await user.upload(input, validFile);

    await waitFor(() => {
      expect(uploadAndExtract).toHaveBeenCalledWith('proj-1', validFile);
      expect(onExtracted).toHaveBeenCalledWith(MOCK_EXTRACTION);
    });
  });

  it('renders extraction error message when uploadAndExtract rejects', async () => {
    vi.mocked(uploadAndExtract).mockRejectedValue(new Error('Markitdown unavailable'));
    const user = userEvent.setup();
    render(<DocumentUpload projectId="proj-1" onExtracted={onExtracted} />);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const validFile = makeFile('guide.pdf', 1024);
    await user.upload(input, validFile);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Extraction failed: Markitdown unavailable',
      );
    });

    expect(onExtracted).not.toHaveBeenCalled();
  });
});
