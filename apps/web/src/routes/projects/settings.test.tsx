import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as rtlRender, screen, waitFor } from '@testing-library/react';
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

      await waitFor(() => {
        const radio = screen.getByDisplayValue('aggressive') as HTMLInputElement;
        expect(radio.checked).toBe(true);
      });
    });
  });

  describe('PATCH submission', () => {
    it('calls updateSettings when Save is clicked', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());
      vi.mocked(settingsClientMock.updateSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => screen.getByLabelText('Save settings'));
      await user.click(screen.getByLabelText('Save settings'));

      await waitFor(() => {
        expect(settingsClientMock.updateSettings).toHaveBeenCalledWith(
          'proj-1',
          expect.objectContaining({ frequencyPreset: 'balanced' }),
        );
      });
    });

    it('does not include any smtp/fromAddress keys in PATCH dto', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());
      vi.mocked(settingsClientMock.updateSettings).mockResolvedValue(makeSettings());

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => screen.getByLabelText('Save settings'));
      await user.click(screen.getByLabelText('Save settings'));

      await waitFor(() => {
        const dto = vi.mocked(settingsClientMock.updateSettings).mock.calls[0]?.[1] ?? {};
        expect(dto).not.toHaveProperty('smtp');
        expect(dto).not.toHaveProperty('fromAddress');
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

      // The embedded ScreenDomain form renders — assert the input, not the old
      // static "contact support" message (which was a product dead-end).
      await waitFor(() => {
        expect(screen.getByLabelText(/^sending domain$/i)).toBeInTheDocument();
      });
      expect(
        screen.getByRole('button', { name: /register domain and continue/i }),
      ).toBeInTheDocument();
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
      // showBackLink={false} — no dead link to /onboarding/kb inside Settings.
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
      await user.click(screen.getByRole('button', { name: /register domain and continue/i }));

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

  describe('validation errors', () => {
    it('surfaces error message from failed updateSettings call', async () => {
      const user = userEvent.setup();
      vi.mocked(settingsClientMock.getSettings).mockResolvedValue(makeSettings());
      vi.mocked(settingsClientMock.updateSettings).mockRejectedValue(
        new Error('Validation failed'),
      );

      render(
        <MemoryRouter>
          <Settings />
        </MemoryRouter>,
      );

      await waitFor(() => screen.getByLabelText('Save settings'));
      await user.click(screen.getByLabelText('Save settings'));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/Validation failed/);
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
