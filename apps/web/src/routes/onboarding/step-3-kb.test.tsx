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
}));

vi.mock('@/lib/use-wizard-state', () => ({
  useWizardState: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const onboardingClientMock = await import('@/lib/onboarding-client');
const useWizardStateMock = await import('@/lib/use-wizard-state');
const { Step3Kb } = await import('./step-3-kb');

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
  });
  return { patchScratch, setStep };
}

describe('Step3Kb', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  it('pre-fills product facts from scratch state', () => {
    makeWizardHook();

    render(
      <MemoryRouter>
        <Step3Kb />
      </MemoryRouter>,
    );

    expect((screen.getByLabelText('Product name') as HTMLInputElement).value).toBe('MyApp');
    expect((screen.getByLabelText('Value proposition') as HTMLTextAreaElement).value).toBe(
      'Great value',
    );
  });

  it('calls saveProductFacts and patchScratch on submit', async () => {
    const user = userEvent.setup();
    const { patchScratch, setStep } = makeWizardHook();

    vi.mocked(onboardingClientMock.saveProductFacts).mockResolvedValue({ ...preloadedFacts });

    render(
      <MemoryRouter>
        <Step3Kb />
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
      expect(setStep).toHaveBeenCalledWith(3);
    });
  });

  it('shows error message when saveProductFacts fails', async () => {
    const user = userEvent.setup();
    makeWizardHook();

    vi.mocked(onboardingClientMock.saveProductFacts).mockRejectedValue(new Error('Save failed'));

    render(
      <MemoryRouter>
        <Step3Kb />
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
        <Step3Kb />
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
});
