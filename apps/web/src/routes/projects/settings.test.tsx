import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement, ReactNode } from 'react';
import { createTestQueryClient } from '@/test-utils/render-with-providers';
import type { ProjectSettings } from '@/lib/settings-client';
import type { EmailDomain } from '@/lib/email-domain-client';

// Settings page mounts components that use TanStack Query (EmailFooterSection
// in particular) — every render must run inside a QueryClientProvider. We
// keep the existing per-test MemoryRouter blocks intact and wrap the tree in
// a fresh QueryClient on each call.
const render = (ui: ReactElement) => {
  const client: QueryClient = createTestQueryClient();
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return rtlRender(ui, { wrapper: Wrapper });
};

// ── localStorage shim ─────────────────────────────────────────────────────────
const _localStorageStore: Record<string, string> = {};
const _localStorageMock = {
  getItem: (key: string): string | null => _localStorageStore[key] ?? null,
  setItem: (key: string, value: string): void => {
    _localStorageStore[key] = value;
  },
  removeItem: (key: string): void => {
    delete _localStorageStore[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_localStorageStore)) {
      delete _localStorageStore[k];
    }
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});
Object.defineProperty(globalThis, 'navigator', {
  value: { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } },
  writable: true,
  configurable: true,
});
// ─────────────────────────────────────────────────────────────────────────────

// Mock chat-context so Settings renders without ChatContextProvider
vi.mock('@/lib/chat-context', () => ({
  useChatContext: () => [{ kind: 'none' }, vi.fn()],
}));

vi.mock('@/lib/settings-client', () => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock('@/lib/email-domain-client', () => ({
  get: vi.fn(),
  register: vi.fn(),
  recheck: vi.fn(),
}));

vi.mock('@/lib/onboarding-client', () => ({
  listKeyActions: vi.fn().mockResolvedValue([]),
  createKeyAction: vi.fn(),
  updateKeyAction: vi.fn(),
  deleteKeyAction: vi.fn(),
  listApiKeys: vi.fn().mockResolvedValue([]),
  createApiKey: vi.fn(),
  revokeApiKey: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

vi.mock('@/lib/kb-upload-client', () => ({
  uploadAndExtract: vi.fn(),
  commitExtraction: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  listMcpKeys: vi.fn().mockResolvedValue({ keys: [] }),
  issueMcpKey: vi.fn(),
  revokeMcpKey: vi.fn(),
  listAgentActions: vi.fn().mockResolvedValue({ actions: [] }),
}));

vi.mock('@/lib/api-keys-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-keys-client')>();
  return {
    ...actual,
    listApiKeys: vi.fn().mockResolvedValue([]),
    issueApiKey: vi.fn(),
    revokeApiKey: vi.fn(),
  };
});

vi.mock('@/lib/webhooks-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/webhooks-client')>();
  return {
    ...actual,
    listWebhookEndpoints: vi.fn().mockResolvedValue([]),
    createWebhookEndpoint: vi.fn(),
    updateWebhookEndpoint: vi.fn(),
    deleteWebhookEndpoint: vi.fn(),
    listWebhookDeliveries: vi.fn().mockResolvedValue({
      deliveries: [],
      meta: { pagination: { total: 0, limit: 50 } },
    }),
    redeliverWebhook: vi.fn(),
  };
});

vi.mock('@/lib/brand-profile-client', () => ({
  getBrandProfile: vi.fn().mockResolvedValue({ active: null, history: [] }),
  recaptureBrandProfile: vi.fn(),
  updateBrandProfile: vi.fn(),
}));

vi.mock('@/lib/voice-fine-tune-client', () => ({
  getVoiceFineTune: vi.fn().mockResolvedValue({
    profile: null,
    sampleCount: null,
    analyzedAt: null,
  }),
  uploadVoiceCorpus: vi.fn(),
  clearVoiceFineTune: vi.fn(),
  parseCsv: vi.fn().mockReturnValue([]),
}));

vi.mock('@/lib/memory-client', () => ({
  listMemoryNotes: vi.fn().mockResolvedValue([]),
  addMemoryNote: vi.fn(),
  deleteMemoryNote: vi.fn(),
}));

vi.mock('@/lib/api/templates', () => ({
  listTemplates: vi.fn().mockResolvedValue({ data: [] }),
  setDefaultTemplate: vi.fn(),
  regenerateTemplates: vi.fn(),
}));

vi.mock('@/lib/auth-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth-client')>();
  return {
    ...actual,
    getProjects: vi.fn().mockResolvedValue([]),
    deleteProject: vi.fn(),
  };
});

const settingsClientMock = await import('@/lib/settings-client');
const emailDomainClientMock = await import('@/lib/email-domain-client');
const kbUploadClientMock = await import('@/lib/kb-upload-client');
const { Settings } = await import('./settings');

function makeSettings(overrides: Partial<ProjectSettings> = {}): ProjectSettings {
  return {
    frequencyPreset: 'balanced',
    deadlineHours: 3,
    quietHoursStart: 22,
    quietHoursEnd: 8,
    autoSendEnabled: true,
    replyTo: null,
    voiceInstructions: null,
    fromLocalPart: 'hello',
    draftGenerationStrategy: 'cohort_with_opener',
    hasAvatar: false,
    avatarUpdatedAt: null,
    // Email-footer fields (added 2026-05-28). Default to nulls; specific
    // tests override.
    brandLogoUrl: null,
    brandTagline: null,
    brandSocials: null,
    mailingAddress: null,
    language: null,
    ...overrides,
  };
}

function makeDomain(overrides: Partial<EmailDomain> = {}): EmailDomain {
  return {
    id: 'domain-1',
    name: 'acme.io',
    dkimHost: 'pm._domainkey.acme.io',
    dkimTextValue: 'k=rsa; p=AAAA...',
    returnPathHost: 'pm-bounces.acme.io',
    returnPathCNAMEValue: 'pm.mtasv.net',
    dkimVerified: false,
    transientSendActive: true,
    status: 'pending_dns',
    recommendedDmarcTxt: 'v=DMARC1; p=quarantine; rua=mailto:dmarc@vibefollow.com',
    ...overrides,
  };
}

describe('Settings route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    // Default: domain GET resolves to a registered domain so the SendingDomainSection renders.
    vi.mocked(emailDomainClientMock.get).mockResolvedValue(makeDomain());
    // Reset the URL hash between tests; Settings reads it on mount to pick
    // the active tab and sets it on tab switches via replaceState.
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  });

  /**
   * The Settings route is now tabbed (Sending / Targeting / Content / Integrations).
   * Tests that assert on content nested under a non-default tab need to navigate
   * there first — either by clicking the tab button or by pre-seeding the URL hash.
   */
  async function openTab(label: string): Promise<void> {
    const user = userEvent.setup();
    const tab = await screen.findByRole('tab', { name: new RegExp(`^${label}$`, 'i') });
    await user.click(tab);
  }

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  describe('form pre-filled from GET', () => {
    it('pre-fills reply-to from loaded settings', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({ replyTo: 'support@myapp.com' }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        const replyInput = screen.getByLabelText('Reply-to address') as HTMLInputElement;
        expect(replyInput.value).toBe('support@myapp.com');
      });
    });

    it('pre-fills deadline hours from loaded settings', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({ deadlineHours: 8 }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        const input = screen.getByLabelText('Deadline hours') as HTMLInputElement;
        expect(input.value).toBe('8');
      });
    });

    it('checks auto-send checkbox when autoSendEnabled is true', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({ autoSendEnabled: true }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      // The Checkbox primitive (Radix) renders as a button with aria-checked,
      // not a native <input>. .checked is undefined on a button; use the
      // jest-dom toBeChecked() matcher which reads aria-checked properly.
      await waitFor(() => {
        expect(screen.getByLabelText('Auto-send enabled')).toBeChecked();
      });
    });

    it('selects the correct frequency preset radio', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({ frequencyPreset: 'aggressive' }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      // The Aggressive radio is checked when frequencyPreset loads as 'aggressive'.
      // RadioGroupItem renders with aria-checked; use getByRole for reliability.
      await waitFor(() => {
        const radio = screen.getByRole('radio', { name: /aggressive/i });
        expect(radio).toHaveAttribute('aria-checked', 'true');
      });
    });
  });

  describe('per-section PATCH submission', () => {
    it('does not render a global "Save settings" button', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      // Wait for settings to load (any section Save button appears)
      await waitFor(() => screen.getAllByRole('button', { name: /^save$/i }));
      // The global batch submit button must be gone
      expect(screen.queryByRole('button', { name: /save settings/i })).not.toBeInTheDocument();
    });

    it('reply-to section Save PATCHes only { replyTo }', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings({ replyTo: '' }));
      vi.mocked(settingsClientMock.updateSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      // Wait for the reply-to input to be pre-filled
      await waitFor(() => screen.getByLabelText('Reply-to address'));

      // Type a new reply-to value
      await user.clear(screen.getByLabelText('Reply-to address'));
      await user.type(screen.getByLabelText('Reply-to address'), 'new@example.com');

      // Scope the Save button query to the "Reply-to address" section container
      // to avoid ambiguity when multiple sections are rendered simultaneously.
      const section = screen
        .getAllByRole('heading', { level: 2 })
        .find((h) => h.textContent === 'Reply-to address')
        ?.closest('[class*="space-y-5"]') as HTMLElement | undefined;
      expect(section).toBeDefined();
      await user.click(within(section!).getByRole('button', { name: /^save$/i }));

      await waitFor(() => {
        expect(settingsClientMock.updateSettings).toHaveBeenCalledWith(
          'proj-1',
          expect.objectContaining({ replyTo: 'new@example.com' }),
        );
        // Assert the DTO contains exactly the key(s) this section PATCHes.
        const dto = vi.mocked(settingsClientMock.updateSettings).mock.calls[0]?.[1] ?? {};
        expect(Object.keys(dto).sort()).toEqual(['replyTo']);
      });
    });

    it('auto-send section Save PATCHes only { autoSendEnabled }', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({ autoSendEnabled: true }),
      );
      vi.mocked(settingsClientMock.updateSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => screen.getByLabelText('Auto-send enabled'));

      // Toggle the checkbox to make it dirty
      await user.click(screen.getByLabelText('Auto-send enabled'));

      // Scope the Save button query to the "Auto-send" section container.
      const section = screen
        .getAllByRole('heading', { level: 2 })
        .find((h) => h.textContent === 'Auto-send')
        ?.closest('[class*="space-y-5"]') as HTMLElement | undefined;
      expect(section).toBeDefined();
      await user.click(within(section!).getByRole('button', { name: /^save$/i }));

      await waitFor(() => {
        expect(settingsClientMock.updateSettings).toHaveBeenCalledWith(
          'proj-1',
          expect.objectContaining({ autoSendEnabled: false }),
        );
        // Assert the DTO contains exactly the key(s) this section PATCHes.
        const dto = vi.mocked(settingsClientMock.updateSettings).mock.calls[0]?.[1] ?? {};
        expect(Object.keys(dto).sort()).toEqual(['autoSendEnabled']);
      });
    });

    it('does not include any smtp/fromAddress keys in PATCH dto', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({ autoSendEnabled: true }),
      );
      vi.mocked(settingsClientMock.updateSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => screen.getByLabelText('Auto-send enabled'));

      // Trigger a save by dirtying and saving the auto-send section (scoped selector).
      await user.click(screen.getByLabelText('Auto-send enabled'));
      const section = screen
        .getAllByRole('heading', { level: 2 })
        .find((h) => h.textContent === 'Auto-send')
        ?.closest('[class*="space-y-5"]') as HTMLElement | undefined;
      expect(section).toBeDefined();
      await user.click(within(section!).getByRole('button', { name: /^save$/i }));

      await waitFor(() => {
        const dto = vi.mocked(settingsClientMock.updateSettings).mock.calls[0]?.[1] ?? {};
        expect(dto).not.toHaveProperty('smtp');
        expect(dto).not.toHaveProperty('fromAddress');
      });
    });

    it('reply-to Save button is disabled after a successful save (dirty resets)', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings({ replyTo: '' }));
      vi.mocked(settingsClientMock.updateSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => screen.getByLabelText('Reply-to address'));

      // Dirty the field
      await user.clear(screen.getByLabelText('Reply-to address'));
      await user.type(screen.getByLabelText('Reply-to address'), 'reply@example.com');

      const section = screen
        .getAllByRole('heading', { level: 2 })
        .find((h) => h.textContent === 'Reply-to address')
        ?.closest('[class*="space-y-5"]') as HTMLElement | undefined;
      expect(section).toBeDefined();

      const saveButton = within(section!).getByRole('button', { name: /^save$/i });
      // Button must be enabled while dirty
      expect(saveButton).not.toBeDisabled();

      await user.click(saveButton);

      // After the PATCH resolves the baseline is updated → dirty becomes false → button disabled
      await waitFor(() => {
        expect(within(section!).getByRole('button', { name: /^save$/i })).toBeDisabled();
      });
    });

    it('Timing Save button is disabled after a successful joint save (dirty resets)', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(
        makeSettings({ deadlineHours: 3 }),
      );
      vi.mocked(settingsClientMock.updateSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => screen.getByLabelText('Deadline hours'));

      // Dirty the deadline field by changing the value
      const deadlineInput = screen.getByLabelText('Deadline hours') as HTMLInputElement;
      await user.clear(deadlineInput);
      await user.type(deadlineInput, '8');

      const section = screen
        .getAllByRole('heading', { level: 2 })
        .find((h) => h.textContent === 'Timing')
        ?.closest('[class*="space-y-5"]') as HTMLElement | undefined;
      expect(section).toBeDefined();

      const saveButton = within(section!).getByRole('button', { name: /^save$/i });
      // Button must be enabled while dirty
      expect(saveButton).not.toBeDisabled();

      await user.click(saveButton);

      // After the joint PATCH resolves, all three baselines are updated → timingDirty becomes false → button disabled
      await waitFor(() => {
        expect(within(section!).getByRole('button', { name: /^save$/i })).toBeDisabled();
      });
    });
  });

  describe('validation errors', () => {
    it('surfaces error message from failed updateSettings call in reply-to section', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings({ replyTo: '' }));
      vi.mocked(settingsClientMock.updateSettings).mockRejectedValue(
        new Error('Validation failed'),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => screen.getByLabelText('Reply-to address'));
      await user.type(screen.getByLabelText('Reply-to address'), 'new@example.com');
      const section = screen
        .getAllByRole('heading', { level: 2 })
        .find((h) => h.textContent === 'Reply-to address')
        ?.closest('[class*="space-y-5"]') as HTMLElement | undefined;
      expect(section).toBeDefined();
      await user.click(within(section!).getByRole('button', { name: /^save$/i }));

      // There may be multiple alerts (e.g. fetch errors in sub-components).
      // Assert at least one alert contains the expected error message.
      await waitFor(() => {
        const alerts = screen.getAllByRole('alert');
        const hasValidationError = alerts.some((el) =>
          el.textContent?.includes('Validation failed'),
        );
        expect(hasValidationError).toBe(true);
      });
    });
  });

  describe('Sending domain section', () => {
    it('renders the domain name and DKIM record', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        // Domain name renders in the header (both desktop and mobile layouts).
        expect(screen.getByText('acme.io')).toBeInTheDocument();
        // DKIM TXT record body — content is present in both the desktop
        // DnsRow grid and the mobile DnsRecordCard variant. We assert on the
        // record value rather than a layout-specific label.
        expect(screen.getByText(/k=rsa/)).toBeInTheDocument();
      });
    });

    it('shows a single "Sending domain" eyebrow — no duplicate header', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('acme.io')).toBeInTheDocument();
      });

      // Exactly one "Sending domain" eyebrow text — no duplicate from embedded chrome
      const sendingDomainTexts = screen.getAllByText(/^sending domain$/i);
      expect(sendingDomainTexts).toHaveLength(1);
    });

    it('shows the verified badge when status is verified', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());
      vi.mocked(emailDomainClientMock.get).mockResolvedValue(
        makeDomain({ status: 'verified', dkimVerified: true }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/DKIM verified/)).toBeInTheDocument();
      });
    });

    it('renders the self-serve domain registration form when no domain registered', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());
      vi.mocked(emailDomainClientMock.get).mockResolvedValue(null as unknown as EmailDomain);

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      // The embedded ScreenDomain form renders — assert the input and the
      // embedded "Register domain" button (no wizard chrome).
      await waitFor(() => {
        expect(screen.getByLabelText(/^sending domain$/i)).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: /^register domain$/i })).toBeInTheDocument();
    });

    it("does not render the embedded form's back-link into the retired wizard step", async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());
      vi.mocked(emailDomainClientMock.get).mockResolvedValue(null as unknown as EmailDomain);

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByLabelText(/^sending domain$/i)).toBeInTheDocument();
      });
      // embedded — no dead link to /onboarding/kb inside Settings.
      expect(screen.queryByRole('link', { name: /knowledge base/i })).not.toBeInTheDocument();
    });

    it('registers a domain and flips to the domain display on success', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());
      vi.mocked(emailDomainClientMock.get).mockResolvedValue(null as unknown as EmailDomain);
      vi.mocked(emailDomainClientMock.register).mockResolvedValue(
        makeDomain({ name: 'acme.io', status: 'pending_dns' }),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByLabelText(/^sending domain$/i)).toBeInTheDocument();
      });

      await user.type(screen.getByLabelText(/^sending domain$/i), 'acme.io');
      await user.click(screen.getByRole('button', { name: /^register domain$/i }));

      // After register resolves, onSuccess sets the domain → display renders.
      await waitFor(() => {
        expect(emailDomainClientMock.register).toHaveBeenCalledWith('proj-1', {
          domain: 'acme.io',
        });
      });
      await waitFor(() => {
        expect(screen.getByText(/DKIM pending verification/i)).toBeInTheDocument();
      });
    });
  });

  describe('MCP keys section', () => {
    it('renders MCP keys section heading', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Integrations');
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'MCP keys' })).toBeInTheDocument();
      });
    });

    it('renders MCP activity timeline heading', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Integrations');
      await waitFor(() => {
        expect(screen.getByText('MCP activity timeline')).toBeInTheDocument();
      });
    });

    it('renders both new sections inside their anchor elements', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Integrations');
      await waitFor(() => {
        expect(document.getElementById('mcp-keys')).toBeInTheDocument();
        expect(document.getElementById('mcp-activity')).toBeInTheDocument();
      });
    });
  });

  describe('Integrations tab — single-header consistency', () => {
    it('McpKeysSection renders exactly one h2 in the Integrations tab', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      const { container } = render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Integrations');
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'MCP keys' })).toBeInTheDocument();
      });

      const mcpKeysH2s = Array.from(container.querySelectorAll('h2')).filter((h) =>
        h.textContent?.includes('MCP keys'),
      );
      expect(mcpKeysH2s).toHaveLength(1);
    });

    it('McpActivityTimeline renders exactly one h2 in the Integrations tab', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      const { container } = render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Integrations');
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'MCP activity timeline' })).toBeInTheDocument();
      });

      const activityH2s = Array.from(container.querySelectorAll('h2')).filter((h) =>
        h.textContent?.includes('MCP activity timeline'),
      );
      expect(activityH2s).toHaveLength(1);
    });

    it('DevelopersSection renders exactly one h2 in the Integrations tab', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      const { container } = render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Integrations');
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Developers' })).toBeInTheDocument();
      });

      const developersH2s = Array.from(container.querySelectorAll('h2')).filter((h) =>
        h.textContent?.includes('Developers'),
      );
      expect(developersH2s).toHaveLength(1);
    });
  });

  describe('Knowledge base section', () => {
    it('renders the document upload drop zone', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Content');
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /upload document/i })).toBeInTheDocument();
      });
    });

    it('renders the coming-soon caption for document deletion', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Content');
      await waitFor(() => {
        expect(screen.getByText(/deleting documents from the KB/i)).toBeInTheDocument();
      });
    });

    it('shows ExtractionReview after upload, then success row after commit', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      const fakeExtraction = {
        extractionId: 'ext-settings-1',
        filename: 'manual.pdf',
        sections: [
          {
            id: 'sec-0',
            heading: 'Overview',
            preview: 'Overview text',
            fullText: 'Overview text',
            tokenCount: 8,
          },
        ],
        totalTokens: 8,
      };

      vi.mocked(kbUploadClientMock.uploadAndExtract).mockResolvedValue(fakeExtraction);
      vi.mocked(kbUploadClientMock.commitExtraction).mockResolvedValue({
        sourcesCreated: 1,
        chunksCreated: 1,
        filename: 'manual.pdf',
      });

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Content');

      // Wait for the KB section's drop zone to render.
      await waitFor(() => screen.getByRole('button', { name: /upload document/i }));

      // Upload a file via the hidden input.
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      const file = new File(['%PDF-1.4'], 'manual.pdf', { type: 'application/pdf' });
      await user.upload(fileInput, file);

      // ExtractionReview should appear with the section heading.
      await waitFor(() => {
        expect(screen.getByText('Overview')).toBeInTheDocument();
      });

      // Commit the extraction.
      await user.click(screen.getByRole('button', { name: /commit to kb/i }));

      // Success row should appear.
      await waitFor(() => {
        expect(screen.getByText('manual.pdf')).toBeInTheDocument();
        expect(screen.getByText(/1 chunks/)).toBeInTheDocument();
      });
    });
  });

  describe('Content tab — single-header consistency', () => {
    it('MemorySection renders exactly one h2 in the Content tab', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      const { container } = render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Content');
      // Wait for the content tab to settle
      await waitFor(() => {
        expect(screen.getByText('Anything the AI should remember')).toBeInTheDocument();
      });

      // Find the MemorySection card by its unique title, then check its h2
      const memorySectionH2s = Array.from(container.querySelectorAll('h2')).filter((h) =>
        h.textContent?.includes('Anything the AI should remember'),
      );
      expect(memorySectionH2s).toHaveLength(1);
    });

    it('VoiceFineTuneSection renders exactly one h2 in the Content tab', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      const { container } = render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Content');
      await waitFor(() => {
        expect(screen.getByText('Train the AI on your past emails')).toBeInTheDocument();
      });

      const voiceSectionH2s = Array.from(container.querySelectorAll('h2')).filter((h) =>
        h.textContent?.includes('Train the AI on your past emails'),
      );
      expect(voiceSectionH2s).toHaveLength(1);
    });
  });

  describe('Templates section', () => {
    it('renders the "Email templates" section heading', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Content');
      await waitFor(() => {
        expect(screen.getByText('Email templates')).toBeInTheDocument();
      });
    });

    it('renders the TemplatesGrid with empty state when templates list is empty', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());
      // listTemplates already mocked to return { data: [] } globally

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Content');
      await waitFor(() => {
        expect(
          screen.getByText(
            /No templates yet — they appear automatically once your brand profile is captured/i,
          ),
        ).toBeInTheDocument();
      });
    });

    it('renders the #brand-profile anchor wrapping the Brand profile section', async () => {
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await openTab('Content');
      await waitFor(() => {
        // The section element with id="brand-profile" wraps the Brand profile section
        const section = document.getElementById('brand-profile');
        expect(section).toBeInTheDocument();
      });
    });
  });
});
