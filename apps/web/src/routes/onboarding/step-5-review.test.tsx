import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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

vi.mock('@/lib/onboarding-client', () => ({
  listKeyActions: vi.fn(async () => []),
  suggestKeyActions: vi.fn(async () => ({ suggestions: [] })),
  createKeyAction: vi.fn(async () => ({})),
}));

vi.mock('@/lib/settings-client', () => ({
  getSettings: vi.fn(async () => ({
    frequencyPreset: 'balanced',
    deadlineHours: 3,
    quietHoursStart: 22,
    quietHoursEnd: 8,
    autoSendEnabled: true,
  })),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(() => ({
    state: { highestStep: 4 },
    setStep: vi.fn(),
  })),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const { Step5Review } = await import('./step-5-review');

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe('Step5Review', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNavigate.mockReset();
  });

  it('renders the loading state initially', () => {
    render(
      <MemoryRouter>
        <Step5Review />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Reviewing the/i)).toBeInTheDocument();
    expect(screen.getByText(/defaults/i)).toBeInTheDocument();
  });

  it('renders the review screen after settings load', async () => {
    render(
      <MemoryRouter>
        <Step5Review />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText(/Step 05 \/ 06 — Review/i)).toBeInTheDocument();
    });
    // Verifies the new "Step 06" wording (was "Step 05 / 05" before the
    // import-step rewire) and the Save & continue button label.
    expect(screen.getByText(/Almost/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Save and continue to import/i }),
    ).toBeInTheDocument();
  });

  it('shows the cadence + quiet hours summary lines after settings load', async () => {
    render(
      <MemoryRouter>
        <Step5Review />
      </MemoryRouter>,
    );
    await waitFor(() => {
      // "≤ 2 emails / week per user · auto-send deadline 3 h"
      expect(screen.getByText(/2 emails \/ week per user/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/22:00–08:00/i)).toBeInTheDocument();
  });
});
