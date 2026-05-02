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
  suggestKeyActions: vi.fn().mockResolvedValue({
    suggestions: [],
    source: 'fallback-default',
  }),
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

const FOUR_SUGGESTIONS = [
  { name: 'dashboard_created', weight: 8, isConversion: false },
  { name: 'first_integration_connected', weight: 9, isConversion: false },
  { name: 'first_message_sent', weight: 7, isConversion: false },
  { name: 'subscription_upgraded', weight: 10, isConversion: true },
];

const KEY_ACTION_BASE = {
  projectId: 'proj-1',
  requiredCount: 1,
  position: 0,
  createdAt: '2026-01-01T00:00:00Z',
};

describe('Step4KeyActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    // Default: no existing rows, no suggestions
    vi.mocked(onboardingClientMock.listKeyActions).mockResolvedValue([]);
    vi.mocked(onboardingClientMock.suggestKeyActions).mockResolvedValue({
      suggestions: [],
      source: 'fallback-default',
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  // ── AI suggestions pre-populate rows on first mount ───────────────────────

  it('renders 4 editable rows when suggestKeyActions returns 4 suggestions', async () => {
    makeWizardHook();
    vi.mocked(onboardingClientMock.suggestKeyActions).mockResolvedValue({
      suggestions: FOUR_SUGGESTIONS,
      source: 'claude',
    });

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    // Initially shows loader
    expect(screen.getByLabelText('Generating key action suggestions')).toBeInTheDocument();

    // After suggestion resolves, 4 rows appear
    await waitFor(() => {
      expect(screen.getByLabelText('Event name for action 1')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Event name for action 4')).toBeInTheDocument();
    expect(screen.queryByLabelText('Event name for action 5')).not.toBeInTheDocument();
  });

  it('pre-populates suggested event names as editable values', async () => {
    makeWizardHook();
    vi.mocked(onboardingClientMock.suggestKeyActions).mockResolvedValue({
      suggestions: FOUR_SUGGESTIONS,
      source: 'claude',
    });

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('dashboard_created')).toBeInTheDocument();
    });
    expect(screen.getByDisplayValue('subscription_upgraded')).toBeInTheDocument();
  });

  // ── Editing a suggestion's name ───────────────────────────────────────────

  it('allows editing a suggested event name (row state updates)', async () => {
    const user = userEvent.setup();
    makeWizardHook();
    vi.mocked(onboardingClientMock.suggestKeyActions).mockResolvedValue({
      suggestions: [{ name: 'old_name', weight: 5, isConversion: false }],
      source: 'claude',
    });

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('old_name')).toBeInTheDocument();
    });

    const input = screen.getByDisplayValue('old_name');
    await user.clear(input);
    await user.type(input, 'new_name');

    expect(screen.getByDisplayValue('new_name')).toBeInTheDocument();
  });

  // ── "Refine this later" persists current rows + navigates ─────────────────

  it('"Refine this later" persists all current rows as-is and navigates to step-5', async () => {
    const user = userEvent.setup();
    const { setStep } = makeWizardHook();

    vi.mocked(onboardingClientMock.suggestKeyActions).mockResolvedValue({
      suggestions: FOUR_SUGGESTIONS,
      source: 'claude',
    });

    const keyAction = {
      ...KEY_ACTION_BASE,
      id: 'ka-new',
      name: 'dashboard_created',
      eventNames: ['dashboard_created'],
      weight: 8,
      isConversion: false,
    };
    vi.mocked(onboardingClientMock.createKeyAction).mockResolvedValue(keyAction);

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Refine this later')).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText('Refine this later'));

    await waitFor(() => {
      // createKeyAction called for each of the 4 unsaved suggestions
      expect(onboardingClientMock.createKeyAction).toHaveBeenCalledTimes(4);
      expect(setStep).toHaveBeenCalledWith(4);
    });
  });

  // ── Existing saved rows: suggestKeyActions NOT called ─────────────────────

  it('does not call suggestKeyActions when project already has saved key actions', async () => {
    makeWizardHook();

    const existingActions = [
      {
        ...KEY_ACTION_BASE,
        id: 'ka-existing',
        name: 'signed_up',
        eventNames: ['signed_up'],
        weight: 5,
        isConversion: false,
      },
    ];
    vi.mocked(onboardingClientMock.listKeyActions).mockResolvedValue(existingActions);

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await waitFor(() => {
      // The existing action row should be loaded
      expect(screen.getByDisplayValue('signed_up')).toBeInTheDocument();
    });

    // suggestKeyActions must NOT have been called
    expect(onboardingClientMock.suggestKeyActions).not.toHaveBeenCalled();
  });

  // ── Existing tests preserved ──────────────────────────────────────────────

  it('renders at least one key action row (empty state)', async () => {
    makeWizardHook();
    // suggestKeyActions returns empty → one empty row rendered after loading
    vi.mocked(onboardingClientMock.suggestKeyActions).mockResolvedValue({
      suggestions: [],
      source: 'fallback-default',
    });

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Event name for action 1')).toBeInTheDocument();
    });
  });

  it('adds another row when "Add custom action" is clicked', async () => {
    const user = userEvent.setup();
    makeWizardHook();
    vi.mocked(onboardingClientMock.suggestKeyActions).mockResolvedValue({
      suggestions: [{ name: 'signed_up', weight: 5, isConversion: false }],
      source: 'fallback-default',
    });

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Add key action')).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText('Add key action'));

    expect(screen.getByLabelText('Event name for action 2')).toBeInTheDocument();
  });

  it('calls createKeyAction for each valid row on submit', async () => {
    const user = userEvent.setup();
    const { setStep } = makeWizardHook();

    vi.mocked(onboardingClientMock.suggestKeyActions).mockResolvedValue({
      suggestions: [],
      source: 'fallback-default',
    });

    const keyAction = {
      ...KEY_ACTION_BASE,
      id: 'ka-1',
      name: 'signed_up',
      eventNames: ['signed_up'],
      weight: 5,
      isConversion: false,
    };
    vi.mocked(onboardingClientMock.createKeyAction).mockResolvedValue(keyAction);

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Event name for action 1')).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText('Event name for action 1'), 'signed_up');
    await user.click(screen.getByLabelText('Save key actions and continue'));

    await waitFor(() => {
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
    vi.mocked(onboardingClientMock.suggestKeyActions).mockResolvedValue({
      suggestions: [],
      source: 'fallback-default',
    });

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Save key actions and continue')).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText('Save key actions and continue'));

    expect(screen.getByRole('alert')).toHaveTextContent('at least one key action');
    expect(onboardingClientMock.createKeyAction).not.toHaveBeenCalled();
  });

  it('shows error when createKeyAction fails', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(onboardingClientMock.suggestKeyActions).mockResolvedValue({
      suggestions: [],
      source: 'fallback-default',
    });
    vi.mocked(onboardingClientMock.createKeyAction).mockRejectedValue(
      new Error('Event name already exists'),
    );

    render(
      <MemoryRouter>
        <Step4KeyActions />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Event name for action 1')).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText('Event name for action 1'), 'dup_event');
    await user.click(screen.getByLabelText('Save key actions and continue'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Event name already exists');
    });
  });
});
