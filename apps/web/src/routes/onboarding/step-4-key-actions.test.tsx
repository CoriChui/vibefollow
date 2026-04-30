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
  createKeyAction: vi.fn(),
  listKeyActions: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const onboardingClientMock = await import('@/lib/onboarding-client');
const useWizardStateMock = await import('@/lib/use-wizard-state');
const { Step4KeyActions } = await import('./step-4-key-actions');

function makeWizardHook() {
  const setStep = vi.fn();
  vi.mocked(useWizardStateMock.useWizardState).mockReturnValue({
    state: { highestStep: 3, scratch: {} },
    setStep,
    patchScratch: vi.fn(),
    reset: vi.fn(),
  });
  return { setStep };
}

describe('Step4KeyActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders at least one key action row', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Event name for action 1')).toBeInTheDocument();
    expect(screen.getByLabelText('Weight for action 1')).toBeInTheDocument();
  });

  it('adds another row when "Add another action" is clicked', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Add key action'));

    expect(screen.getByLabelText('Event name for action 2')).toBeInTheDocument();
  });

  it('calls createKeyAction for each valid row on submit', async () => {
    const user = userEvent.setup();
    const { setStep } = makeWizardHook();

    const keyAction = {
      id: 'ka-1',
      projectId: 'proj-1',
      name: 'signed_up',
      eventNames: ['signed_up'],
      weight: 5,
      requiredCount: 1,
      isConversion: false,
      position: 0,
      createdAt: '2026-01-01T00:00:00Z',
    };
    vi.mocked(onboardingClientMock.createKeyAction).mockResolvedValue(keyAction);

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Event name for action 1'), 'signed_up');
    await user.click(screen.getByLabelText('Save key actions and continue'));

    await waitFor(() => {
      // Body matches CreateKeyActionDto: { name, eventNames[], weight }.
      // Name falls back to the technical event name when no description is typed.
      expect(onboardingClientMock.createKeyAction).toHaveBeenCalledWith(
        'proj-1',
        expect.objectContaining({
          name: 'signed_up',
          eventNames: ['signed_up'],
        }),
      );
      expect(setStep).toHaveBeenCalledWith(4);
    });
  });

  it('shows validation error when no event names are entered', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await user.click(screen.getByLabelText('Save key actions and continue'));

    expect(screen.getByRole('alert')).toHaveTextContent('at least one key action');
    expect(onboardingClientMock.createKeyAction).not.toHaveBeenCalled();
  });

  it('shows error when createKeyAction fails', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(onboardingClientMock.createKeyAction).mockRejectedValue(
      new Error('Event name already exists'),
    );

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('Event name for action 1'), 'dup_event');
    await user.click(screen.getByLabelText('Save key actions and continue'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Event name already exists');
    });
  });
});
