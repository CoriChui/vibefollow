import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';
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

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

const useWizardStateMock = await import('@/lib/use-wizard-state');
const { WizardShell, StepDots } = await import('./_wizard-shell');

function makeWizardState(highestStep: number) {
  return {
    state: { highestStep, scratch: {} },
    setStep: vi.fn(),
    patchScratch: vi.fn(),
    reset: vi.fn(),
    refetch: vi.fn().mockResolvedValue(undefined),
    loading: false,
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

  it('renders the cream card wrapper', () => {
    vi.mocked(useWizardStateMock.useWizardState).mockReturnValue(makeWizardState(0));

    render(
      <MemoryRouter initialEntries={['/onboarding/project']}>
        <WizardShell />
      </MemoryRouter>,
    );

    // The shell renders a centered full-screen layout wrapping a card.
    // Uses `100dvh` (not `100vh`) so the iOS address bar doesn't push the
    // sticky footer / safe-area inset off-screen on mobile.
    const main = document.querySelector('main');
    expect(main).toBeInTheDocument();
    expect(main).toHaveClass('min-h-[100dvh]');
  });

  it('renders the background ornament SVG', () => {
    vi.mocked(useWizardStateMock.useWizardState).mockReturnValue(makeWizardState(0));

    const { container } = render(
      <MemoryRouter initialEntries={['/onboarding/project']}>
        <WizardShell />
      </MemoryRouter>,
    );

    const svg = container.querySelector('svg[aria-hidden="true"]');
    expect(svg).toBeInTheDocument();
  });
});

describe('StepDots', () => {
  it('renders 5 dots total', () => {
    const { container } = render(<StepDots current={3} total={5} />);
    const dots = container.querySelectorAll('span[aria-hidden="true"]');
    expect(dots).toHaveLength(5);
  });

  it('marks done steps, current step, and future steps distinctly', () => {
    const { container } = render(<StepDots current={3} total={5} />);
    const dots = Array.from(container.querySelectorAll('span[aria-hidden="true"]'));

    // Steps 1 and 2 are done (charcoal — settled, finished)
    expect(dots[0]).toHaveClass('bg-charcoal');
    expect(dots[1]).toHaveClass('bg-charcoal');

    // Step 3 is current (orange pill, 22px wide)
    expect(dots[2]).toHaveClass('bg-orange');
    expect(dots[2]).toHaveClass('w-[22px]');

    // Steps 4–5 are future (cream-deep)
    expect(dots[3]).toHaveClass('bg-cream-deep');
  });

  it('renders step 1 as current when current=1 (no done dots)', () => {
    const { container } = render(<StepDots current={1} total={5} />);
    const dots = Array.from(container.querySelectorAll('span[aria-hidden="true"]'));

    expect(dots[0]).toHaveClass('bg-orange');
    expect(dots[1]).toHaveClass('bg-cream-deep');
  });
});
