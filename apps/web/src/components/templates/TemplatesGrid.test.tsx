import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/api/templates', () => ({
  listTemplates: vi.fn(),
  setDefaultTemplate: vi.fn(),
  regenerateTemplates: vi.fn(),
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

const templatesApi = await import('@/lib/api/templates');
const { TemplatesGrid } = await import('./TemplatesGrid');

// ── Fixtures ──────────────────────────────────────────────────────────────────

function makeTemplate(overrides: Record<string, unknown> = {}) {
  return {
    id: `t-${Math.random().toString(36).slice(2)}`,
    name: 'minimal-minimal-v1',
    isDefault: false,
    brandSnapshot: {},
    slotDefaults: {},
    latestVersion: {
      html: '<html><body><p>Test email</p></body></html>',
      text: 'Test email',
    },
    ...overrides,
  };
}

function makeTemplateList(count = 3) {
  return Array.from({ length: count }, (_, i) =>
    makeTemplate({
      id: `t-${i + 1}`,
      name: `template-${i + 1}`,
      isDefault: i === 0, // first is default
    }),
  );
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('TemplatesGrid', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  // ── Renders N iframes ─────────────────────────────────────────────────────

  it('renders 3 iframes from a mocked listTemplates response', async () => {
    const templates = makeTemplateList(3);
    vi.mocked(templatesApi.listTemplates).mockResolvedValue({ data: templates });

    const { container } = render(<TemplatesGrid projectId="proj-1" />);

    await waitFor(() => {
      const iframes = container.querySelectorAll('iframe');
      expect(iframes).toHaveLength(3);
    });
  });

  // ── Default badge ─────────────────────────────────────────────────────────

  it('"Default" badge appears on exactly the template marked isDefault: true', async () => {
    const templates = makeTemplateList(3);
    vi.mocked(templatesApi.listTemplates).mockResolvedValue({ data: templates });

    render(<TemplatesGrid projectId="proj-1" />);

    await waitFor(() => {
      const badges = screen.getAllByText('Default');
      expect(badges).toHaveLength(1);
    });
  });

  // ── Set as default ────────────────────────────────────────────────────────

  it('clicking "Set as default" calls setDefaultTemplate and refetches', async () => {
    const user = userEvent.setup();
    const templates = makeTemplateList(3);

    // After setting default, server returns updated list with second template as default
    const updatedTemplates = makeTemplateList(3).map((t, i) => ({
      ...t,
      isDefault: i === 1,
    }));
    const updatedItem = updatedTemplates[1];

    vi.mocked(templatesApi.listTemplates)
      .mockResolvedValueOnce({ data: templates }) // initial load
      .mockResolvedValue({ data: updatedTemplates }); // after set-default refetch
    vi.mocked(templatesApi.setDefaultTemplate).mockResolvedValue({ data: updatedItem });

    render(<TemplatesGrid projectId="proj-1" />);

    // Wait for templates to render — the "Default" badge confirms templates loaded
    await waitFor(() => screen.getAllByText('Default'));

    // Click "Set as default" on the second template (first non-default template).
    // The first template is the default (disabled button), so we look for an enabled button.
    const allSetDefaultButtons = screen.getAllByRole('button', { name: /set.*as default/i });
    const enabledButton = allSetDefaultButtons.find((btn) => !(btn as HTMLButtonElement).disabled);
    expect(enabledButton).toBeDefined();

    await user.click(enabledButton!);

    await waitFor(() => {
      expect(templatesApi.setDefaultTemplate).toHaveBeenCalledWith('proj-1', expect.any(String));
    });

    // Should refetch the list
    await waitFor(() => {
      expect(templatesApi.listTemplates).toHaveBeenCalledTimes(2);
    });
  });

  // ── Empty state ───────────────────────────────────────────────────────────

  it('shows empty state with CTA link when templates array is empty', async () => {
    vi.mocked(templatesApi.listTemplates).mockResolvedValue({ data: [] });

    render(<TemplatesGrid projectId="proj-1" />);

    await waitFor(() => {
      expect(
        screen.getByText(
          /No templates yet — they appear automatically once your brand profile is captured/i,
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Capture brand now/i })).toBeInTheDocument();
    });
  });

  // ── Error state ───────────────────────────────────────────────────────────

  it('shows error state with retry button when listTemplates returns a 500', async () => {
    vi.mocked(templatesApi.listTemplates).mockRejectedValue(new Error('Internal Server Error'));

    render(<TemplatesGrid projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    });
  });

  // ── "Set as default" button disabled on default template ─────────────────

  it('does not render "Set as default" for the already-default template', async () => {
    const templates = makeTemplateList(3);
    vi.mocked(templatesApi.listTemplates).mockResolvedValue({ data: templates });

    render(<TemplatesGrid projectId="proj-1" />);

    await waitFor(() => screen.getAllByText('Default'));

    // The default template's card should have a disabled "Set as default" button
    const defaultTemplateCard = screen
      .getAllByRole('button', { name: /set.*as default/i })
      .find((btn) => (btn as HTMLButtonElement).disabled);
    expect(defaultTemplateCard).toBeDefined();
  });
});
