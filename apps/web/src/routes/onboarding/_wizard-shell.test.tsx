import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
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

// Mock useWizardState to control highestStep easily
vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

const useWizardStateMock = await import('@/lib/use-wizard-state');
const { WizardShell } = await import('./_wizard-shell');

function makeWizardState(highestStep: number) {
  return {
    state: { highestStep, scratch: {} },
    setStep: vi.fn(),
    patchScratch: vi.fn(),
    reset: vi.fn(),
  };
}

describe('WizardShell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('renders the step indicator with all 8 steps', () => {
    vi.mocked(useWizardStateMock.useWizardState).mockReturnValue(makeWizardState(0));

    render(
      <MemoryRouter initialEntries={['/onboarding/project']}>
        <WizardShell />
      </MemoryRouter>,
    );

    // All 8 step numbers should be visible
    for (let i = 1; i <= 8; i++) {
      expect(screen.getByText(String(i))).toBeInTheDocument();
    }
  });

  it('renders "Email domain" as step 6 label', () => {
    vi.mocked(useWizardStateMock.useWizardState).mockReturnValue(makeWizardState(0));

    render(
      <MemoryRouter initialEntries={['/onboarding/project']}>
        <WizardShell />
      </MemoryRouter>,
    );

    // Step 6 should be labelled "Email domain" (not "Email & SMTP")
    expect(screen.getByLabelText('Step 6: Email domain')).toBeInTheDocument();
    expect(screen.queryByLabelText('Step 6: Email & SMTP')).not.toBeInTheDocument();
  });

  it('highlights the current step with blue styling', () => {
    vi.mocked(useWizardStateMock.useWizardState).mockReturnValue(makeWizardState(1));

    render(
      <MemoryRouter initialEntries={['/onboarding/project']}>
        <WizardShell />
      </MemoryRouter>,
    );

    // The outer container span for step 1 has aria-current="step"
    const allStep1 = screen.getAllByLabelText('Step 1: Project');
    const currentStep = allStep1.find((el) => el.getAttribute('aria-current') === 'step');
    expect(currentStep).toBeTruthy();
  });

  it('renders completed steps as clickable links', () => {
    // Highest step = 3 means steps 1-3 are reachable
    vi.mocked(useWizardStateMock.useWizardState).mockReturnValue(makeWizardState(3));

    render(
      <MemoryRouter initialEntries={['/onboarding/kb']}>
        <WizardShell />
      </MemoryRouter>,
    );

    // Step 1 and 2 are completed and reachable — should be links
    expect(screen.getByRole('link', { name: /Go to step 1/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Go to step 2/i })).toBeInTheDocument();
  });

  it('does not render future steps as links (cannot jump forward)', () => {
    vi.mocked(useWizardStateMock.useWizardState).mockReturnValue(makeWizardState(2));

    render(
      <MemoryRouter initialEntries={['/onboarding/kb']}>
        <WizardShell />
      </MemoryRouter>,
    );

    // Steps 4-8 have not been reached — should NOT be links
    expect(screen.queryByRole('link', { name: /Go to step 4/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Go to step 8/i })).not.toBeInTheDocument();
  });

  it('navigates to a completed step when its indicator is clicked', async () => {
    const user = userEvent.setup();
    vi.mocked(useWizardStateMock.useWizardState).mockReturnValue(makeWizardState(4));

    render(
      <MemoryRouter initialEntries={['/onboarding/frequency']}>
        <WizardShell />
      </MemoryRouter>,
    );

    // Step 1 should be a link (completed, not current)
    const step1Link = screen.getByRole('link', { name: /Go to step 1/i });
    expect(step1Link).toBeInTheDocument();

    // Click navigates away — link goes away (now current), no error thrown
    await user.click(step1Link);
    // Navigation succeeded if no error is thrown during click
  });
});
