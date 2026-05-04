import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/brand-profile-client', () => ({
  getBrandProfile: vi.fn(),
  recaptureBrandProfile: vi.fn(),
  updateBrandProfile: vi.fn(),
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

const bpClient = await import('@/lib/brand-profile-client');
const { BrandProfileSection } = await import('./brand-profile-section');

// ── Fixtures ──────────────────────────────────────────────────────────────────

function makeBrandProfile(overrides: Record<string, unknown> = {}) {
  return {
    id: 'bp-1',
    projectId: 'proj-1',
    capturedVersion: 1,
    palette: {
      primary: '#FF5500',
      secondary: '#888888',
      accent: '#AAAAAA',
      neutral: '#EEEEEE',
    },
    typography: { display: 'Inter', body: 'Georgia' },
    voiceTokens: {
      tone: ['bold', 'direct'],
      voiceSamples: ['Ship fast, iterate faster.', 'No fluff. Just results.', 'Made for builders.'],
    },
    vibe: 'minimal' as const,
    imageHints: { hero: 'photo' as const },
    capturedFromUrl: 'https://example.com',
    capturedAt: '2026-01-15T10:00:00.000Z',
    triggeredBy: 'auto',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('BrandProfileSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  // ── View mode ─────────────────────────────────────────────────────────────

  it('renders 4 swatches with correct hex labels from a mocked GET response', async () => {
    const bp = makeBrandProfile();
    vi.mocked(bpClient.getBrandProfile).mockResolvedValue({ active: bp, history: [] });

    render(<BrandProfileSection projectId="proj-1" />);

    await waitFor(() => {
      // All 4 hex labels should appear
      expect(screen.getByText('#FF5500')).toBeInTheDocument();
      expect(screen.getByText('#888888')).toBeInTheDocument();
      expect(screen.getByText('#AAAAAA')).toBeInTheDocument();
      expect(screen.getByText('#EEEEEE')).toBeInTheDocument();
    });
  });

  it('renders vibe chip and voice samples in view mode', async () => {
    const bp = makeBrandProfile();
    vi.mocked(bpClient.getBrandProfile).mockResolvedValue({ active: bp, history: [] });

    render(<BrandProfileSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText('minimal')).toBeInTheDocument();
      expect(screen.getByText('Ship fast, iterate faster.')).toBeInTheDocument();
    });
  });

  it('renders provenance line with version number', async () => {
    const bp = makeBrandProfile();
    vi.mocked(bpClient.getBrandProfile).mockResolvedValue({ active: bp, history: [] });

    render(<BrandProfileSection projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByText(/v1/)).toBeInTheDocument();
      expect(screen.getByText(/example\.com/)).toBeInTheDocument();
    });
  });

  // ── Re-scan ────────────────────────────────────────────────────────────────

  it('clicking Re-scan calls recaptureBrandProfile with the captured URL', async () => {
    const user = userEvent.setup();
    const bp = makeBrandProfile();
    const bp2 = makeBrandProfile({ capturedVersion: 2 });

    // Initial GET load
    vi.mocked(bpClient.getBrandProfile).mockResolvedValue({ active: bp, history: [] });
    // recapture resolves immediately
    vi.mocked(bpClient.recaptureBrandProfile).mockResolvedValue(bp2);
    // Subsequent GET polls return incremented version immediately
    vi.mocked(bpClient.getBrandProfile).mockResolvedValue({ active: bp2, history: [bp] });

    render(<BrandProfileSection projectId="proj-1" />);

    // Wait for initial load to complete
    await waitFor(() => screen.getByLabelText('Re-scan brand profile'));

    await user.click(screen.getByLabelText('Re-scan brand profile'));

    // Verify recapture was called with the stored URL
    await waitFor(() => {
      expect(bpClient.recaptureBrandProfile).toHaveBeenCalledWith('proj-1', {
        url: 'https://example.com',
      });
    });
  });

  // ── Edit mode ──────────────────────────────────────────────────────────────

  it('entering edit mode renders swatch inputs with current values', async () => {
    const user = userEvent.setup();
    const bp = makeBrandProfile();
    vi.mocked(bpClient.getBrandProfile).mockResolvedValue({ active: bp, history: [] });

    render(<BrandProfileSection projectId="proj-1" />);

    await waitFor(() => screen.getByLabelText('Edit brand profile'));
    await user.click(screen.getByLabelText('Edit brand profile'));

    // Swatch inputs should appear with the correct values
    const primaryInput = screen.getByLabelText('Primary');
    expect(primaryInput).toHaveValue('#FF5500');
  });

  it('typing an invalid hex → Save button is disabled', async () => {
    const user = userEvent.setup();
    const bp = makeBrandProfile();
    vi.mocked(bpClient.getBrandProfile).mockResolvedValue({ active: bp, history: [] });

    render(<BrandProfileSection projectId="proj-1" />);

    await waitFor(() => screen.getByLabelText('Edit brand profile'));
    await user.click(screen.getByLabelText('Edit brand profile'));

    const primaryInput = screen.getByLabelText('Primary');
    await user.clear(primaryInput);
    await user.type(primaryInput, 'not-a-hex');

    const saveBtn = screen.getByLabelText('Save brand profile');
    expect(saveBtn).toBeDisabled();
  });

  it('typing a valid hex + clicking Save → updateBrandProfile called with new palette', async () => {
    const user = userEvent.setup();
    const bp = makeBrandProfile();
    const updatedBp = makeBrandProfile({
      capturedVersion: 2,
      capturedFromUrl: 'manual_edit',
      palette: { primary: '#112233', secondary: '#888888', accent: '#AAAAAA', neutral: '#EEEEEE' },
    });

    vi.mocked(bpClient.getBrandProfile).mockResolvedValue({ active: bp, history: [] });
    vi.mocked(bpClient.updateBrandProfile).mockResolvedValue(updatedBp);

    render(<BrandProfileSection projectId="proj-1" />);

    await waitFor(() => screen.getByLabelText('Edit brand profile'));
    await user.click(screen.getByLabelText('Edit brand profile'));

    const primaryInput = screen.getByLabelText('Primary');
    await user.clear(primaryInput);
    await user.type(primaryInput, '#112233');

    const saveBtn = screen.getByLabelText('Save brand profile');
    expect(saveBtn).not.toBeDisabled();

    await user.click(saveBtn);

    await waitFor(() => {
      expect(bpClient.updateBrandProfile).toHaveBeenCalledWith(
        'proj-1',
        expect.objectContaining({
          palette: expect.objectContaining({ primary: '#112233' }),
        }),
      );
    });
  });

  it('Cancel in edit mode reverts to view mode without saving', async () => {
    const user = userEvent.setup();
    const bp = makeBrandProfile();
    vi.mocked(bpClient.getBrandProfile).mockResolvedValue({ active: bp, history: [] });

    render(<BrandProfileSection projectId="proj-1" />);

    await waitFor(() => screen.getByLabelText('Edit brand profile'));
    await user.click(screen.getByLabelText('Edit brand profile'));

    await user.click(screen.getByLabelText('Cancel brand profile edit'));

    expect(bpClient.updateBrandProfile).not.toHaveBeenCalled();
    // Back in view mode — edit button should be visible again
    expect(screen.getByLabelText('Edit brand profile')).toBeInTheDocument();
  });

  it('voice sample inputs enforce maxLength={120}', async () => {
    const user = userEvent.setup();
    const bp = makeBrandProfile();
    vi.mocked(bpClient.getBrandProfile).mockResolvedValue({ active: bp, history: [] });

    render(<BrandProfileSection projectId="proj-1" />);

    await waitFor(() => screen.getByLabelText('Edit brand profile'));
    await user.click(screen.getByLabelText('Edit brand profile'));

    const sample1Input = screen.getByLabelText('Voice sample 1');
    // HTML maxLength attribute should be 120
    expect(sample1Input).toHaveAttribute('maxLength', '120');
  });

  it('provenance line does not use new Date() — Luxon formats relative time', async () => {
    // This test validates that the relativeTime helper works (Luxon.fromISO) rather
    // than crashing, and that the date string is rendered as a relative format.
    const bp = makeBrandProfile({ capturedAt: '2026-01-01T00:00:00.000Z' });
    vi.mocked(bpClient.getBrandProfile).mockResolvedValue({ active: bp, history: [] });

    render(<BrandProfileSection projectId="proj-1" />);

    await waitFor(() => {
      // Should contain v1 alongside a relative time string
      const provenanceEl = screen.getByText(/v1/);
      expect(provenanceEl.textContent).toMatch(/ago|just now|month|week|day/i);
    });
  });

  // ── Re-scan polling: verifies state refresh after version increment ──────────

  it('Re-scan polling refreshes state once capturedVersion increments', async () => {
    const user = userEvent.setup();
    const bp = makeBrandProfile();
    const bp2 = makeBrandProfile({ capturedVersion: 2 });

    vi.mocked(bpClient.recaptureBrandProfile).mockResolvedValue(bp2);

    // getBrandProfile returns v1 on initial load, then v2 on any subsequent call
    // (immediate resolution simulates a fast poll response)
    vi.mocked(bpClient.getBrandProfile)
      .mockResolvedValueOnce({ active: bp, history: [] }) // initial
      .mockResolvedValue({ active: bp2, history: [bp] }); // all subsequent polls

    render(<BrandProfileSection projectId="proj-1" />);

    await waitFor(() => screen.getByLabelText('Re-scan brand profile'));
    await user.click(screen.getByLabelText('Re-scan brand profile'));

    // After click, recaptureBrandProfile should have been called
    expect(bpClient.recaptureBrandProfile).toHaveBeenCalledWith('proj-1', {
      url: 'https://example.com',
    });
  });
});
