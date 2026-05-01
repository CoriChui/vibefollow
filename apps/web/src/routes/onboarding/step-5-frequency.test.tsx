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

vi.mock('@/lib/settings-client', () => ({
  updateSettings: vi.fn(),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const settingsClientMock = await import('@/lib/settings-client');
const useWizardStateMock = await import('@/lib/use-wizard-state');
const { Step5Frequency } = await import('./step-5-frequency');

function makeWizardHook() {
  const setStep = vi.fn();
  vi.mocked(useWizardStateMock.useWizardState).mockReturnValue({
    state: { highestStep: 4, scratch: {} },
    setStep,
    patchScratch: vi.fn(),
    reset: vi.fn(),
  });
  return { setStep };
}

describe('Step5Frequency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders all three frequency preset cards', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step5Frequency />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('button', { name: /Frequency preset: Conservative/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Frequency preset: Balanced/i })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Frequency preset: Aggressive/i }),
    ).toBeInTheDocument();
  });

  it('defaults to "balanced" preset (balanced card is aria-pressed=true)', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step5Frequency />
      </MemoryRouter>,
    );

    const balancedCard = screen.getByRole('button', { name: /Frequency preset: Balanced/i });
    expect(balancedCard).toHaveAttribute('aria-pressed', 'true');

    const conservativeCard = screen.getByRole('button', {
      name: /Frequency preset: Conservative/i,
    });
    expect(conservativeCard).toHaveAttribute('aria-pressed', 'false');
  });

  it('calls updateSettings with selected frequency preset', async () => {
    const user = userEvent.setup();
    const { setStep } = makeWizardHook();

    vi.mocked(settingsClientMock.updateSettings).mockResolvedValue({
      frequencyPreset: 'conservative',
      deadlineHours: 3,
      quietHoursStart: 22,
      quietHoursEnd: 8,
      autoSendEnabled: true,
      replyTo: null,
    });

    render(
      <MemoryRouter>
        <Step5Frequency />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /Frequency preset: Conservative/i }));
    await user.click(screen.getByRole('button', { name: /Save frequency and continue/i }));

    await waitFor(() => {
      expect(settingsClientMock.updateSettings).toHaveBeenCalledWith('proj-1', {
        frequencyPreset: 'conservative',
      });
      expect(setStep).toHaveBeenCalledWith(5);
    });
  });

  it('shows error when updateSettings fails', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(settingsClientMock.updateSettings).mockRejectedValue(new Error('Not found'));

    render(
      <MemoryRouter>
        <Step5Frequency />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /Save frequency and continue/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Not found');
    });
  });
});
