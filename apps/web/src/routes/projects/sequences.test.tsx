import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { Sequence } from '@/lib/api/sequences';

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
// ─────────────────────────────────────────────────────────────────────────────

// Mock sequences API
vi.mock('@/lib/api/sequences', () => ({
  listSequences: vi.fn(),
  getSequence: vi.fn(),
  createSequence: vi.fn(),
  pauseSequence: vi.fn(),
  resumeSequence: vi.fn(),
  activateSequence: vi.fn(),
}));

// Mock audiences API
vi.mock('@/lib/api/audiences', () => ({
  listAudiences: vi.fn(),
  deleteAudience: vi.fn(),
}));

// Mock templates API
vi.mock('@/lib/api/templates', () => ({
  listTemplates: vi.fn(),
}));

// Mock env
vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

// Mock auth-client — the Sequences page resolves the active project's
// billing tier via getProjects() to decide whether to lock the page.
vi.mock('@/lib/auth-client', () => ({
  getProjects: vi.fn(),
}));

const seqApi = await import('@/lib/api/sequences');
const audiencesApi = await import('@/lib/api/audiences');
const templatesApi = await import('@/lib/api/templates');
const authClient = await import('@/lib/auth-client');
const { Sequences } = await import('./sequences');

/** Active project row used by getProjects() — only `plan` matters here. */
function makeProject(plan: NonNullable<import('@/lib/auth-client').Project['plan']>) {
  return {
    id: 'proj-1',
    name: 'Acme',
    timezone: 'UTC',
    status: 'active',
    founderId: 'f-1',
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    plan,
  };
}

// ── Factories ─────────────────────────────────────────────────────────────────

function makeSequence(overrides: Partial<Sequence> = {}): Sequence {
  return {
    id: 'seq-1',
    projectId: 'proj-1',
    name: 'Onboarding drip',
    status: 'draft',
    audienceId: null,
    steps: [],
    enrollmentCount: 0,
    lastActivityAt: null,
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('Sequences route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
    vi.mocked(audiencesApi.listAudiences).mockResolvedValue([]);
    // Default: paid project → page fully interactive. Trial-specific tests
    // override this with a `trial` plan.
    vi.mocked(authClient.getProjects).mockResolvedValue([makeProject('startup')]);
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
  });

  describe('table render', () => {
    it('renders sequence rows with name and status badge', async () => {
      vi.mocked(seqApi.listSequences).mockResolvedValue([
        makeSequence({ id: 'seq-1', name: 'Onboarding drip', status: 'active' }),
        makeSequence({ id: 'seq-2', name: 'Win-back', status: 'paused' }),
      ]);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Onboarding drip')).toBeInTheDocument();
        expect(screen.getByText('Win-back')).toBeInTheDocument();
      });

      // Status badges
      expect(screen.getByText('active')).toBeInTheDocument();
      expect(screen.getByText('paused')).toBeInTheDocument();
    });

    it('renders step count and enrollment count at <md', async () => {
      vi.mocked(seqApi.listSequences).mockResolvedValue([
        makeSequence({
          steps: [
            { id: 's1', sequenceId: 'seq-1', stepIndex: 0, templateId: 't1', delayHours: 24 },
            { id: 's2', sequenceId: 'seq-1', stepIndex: 1, templateId: 't2', delayHours: 48 },
          ],
          enrollmentCount: 150,
        }),
      ]);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Onboarding drip')).toBeInTheDocument();
      });

      // jsdom matchMedia mock returns matches:false → useIsBelow('md') is
      // true, so the mobile DataCard list renders. Steps + enrolled count
      // appear inline in the Secondary slot ("2 steps · 150 enrolled").
      expect(screen.getByText(/2 steps/)).toBeInTheDocument();
      expect(screen.getByText(/150 enrolled/)).toBeInTheDocument();
    });

    it('shows empty state when no sequences exist', async () => {
      vi.mocked(seqApi.listSequences).mockResolvedValue([]);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no sequences found/i)).toBeInTheDocument();
      });
    });

    it('shows error when no project is selected', async () => {
      _localStorageMock.clear();

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no active project selected/i)).toBeInTheDocument();
      });
    });
  });

  describe('side panel', () => {
    it('row click opens the side panel with sequence steps', async () => {
      const user = userEvent.setup();
      const seq = makeSequence({
        id: 'seq-10',
        name: 'Trial drip',
        status: 'active',
        steps: [
          {
            id: 'step-1',
            sequenceId: 'seq-10',
            stepIndex: 0,
            templateId: 'tpl-1',
            templateName: 'Welcome email',
            delayHours: 0,
          },
          {
            id: 'step-2',
            sequenceId: 'seq-10',
            stepIndex: 1,
            templateId: 'tpl-2',
            templateName: 'Day 3 nudge',
            delayHours: 72,
          },
        ],
      });
      vi.mocked(seqApi.listSequences).mockResolvedValue([seq]);
      vi.mocked(seqApi.getSequence).mockResolvedValue(seq);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Trial drip')).toBeInTheDocument();
      });

      await user.click(
        screen.getByRole('button', { name: /view details for sequence trial drip/i }),
      );

      await waitFor(() => {
        expect(seqApi.getSequence).toHaveBeenCalledWith('proj-1', 'seq-10');
      });

      // Step names appear in the panel
      await waitFor(() => {
        expect(screen.getByText('Welcome email')).toBeInTheDocument();
        expect(screen.getByText('Day 3 nudge')).toBeInTheDocument();
      });
    });
  });

  describe('pause / resume', () => {
    it('clicking Pause shows confirm dialog and on confirm calls pauseSequence', async () => {
      const user = userEvent.setup();
      const seq = makeSequence({ id: 'seq-20', name: 'Active drip', status: 'active' });
      vi.mocked(seqApi.listSequences).mockResolvedValue([seq]);
      vi.mocked(seqApi.pauseSequence).mockResolvedValue(undefined);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Active drip')).toBeInTheDocument();
      });

      const pauseBtn = screen.getByRole('button', { name: /pause sequence active drip/i });
      await user.click(pauseBtn);

      // Confirm dialog appears
      await waitFor(() => {
        expect(screen.getByText(/pause "active drip"/i)).toBeInTheDocument();
      });

      // Confirm
      const confirmBtn = screen.getByRole('button', { name: /^pause$/i });
      await user.click(confirmBtn);

      await waitFor(() => {
        expect(seqApi.pauseSequence).toHaveBeenCalledWith('proj-1', 'seq-20');
      });

      // Status flips to paused
      await waitFor(() => {
        expect(screen.getByText('paused')).toBeInTheDocument();
      });
    });

    it('clicking Resume shows confirm dialog and on confirm calls resumeSequence', async () => {
      const user = userEvent.setup();
      const seq = makeSequence({ id: 'seq-21', name: 'Paused drip', status: 'paused' });
      vi.mocked(seqApi.listSequences).mockResolvedValue([seq]);
      vi.mocked(seqApi.resumeSequence).mockResolvedValue(undefined);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Paused drip')).toBeInTheDocument();
      });

      const resumeBtn = screen.getByRole('button', { name: /resume sequence paused drip/i });
      await user.click(resumeBtn);

      // Confirm dialog appears
      await waitFor(() => {
        expect(screen.getByText(/resume "paused drip"/i)).toBeInTheDocument();
      });

      // Confirm
      const confirmBtn = screen.getByRole('button', { name: /^resume$/i });
      await user.click(confirmBtn);

      await waitFor(() => {
        expect(seqApi.resumeSequence).toHaveBeenCalledWith('proj-1', 'seq-21');
      });

      // Status flips to active
      await waitFor(() => {
        expect(screen.getByText('active')).toBeInTheDocument();
      });
    });

    it('cancel on confirm dialog does not call pauseSequence', async () => {
      const user = userEvent.setup();
      const seq = makeSequence({ id: 'seq-22', name: 'Keep active', status: 'active' });
      vi.mocked(seqApi.listSequences).mockResolvedValue([seq]);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Keep active')).toBeInTheDocument();
      });

      const pauseBtn = screen.getByRole('button', { name: /pause sequence keep active/i });
      await user.click(pauseBtn);

      await waitFor(() => {
        expect(screen.getByText(/pause "keep active"/i)).toBeInTheDocument();
      });

      const cancelBtn = screen.getByRole('button', { name: /cancel/i });
      await user.click(cancelBtn);

      expect(seqApi.pauseSequence).not.toHaveBeenCalled();
    });
  });

  describe('new sequence wizard', () => {
    it('wizard happy path: audience → templates → review → create', async () => {
      const user = userEvent.setup();
      vi.mocked(seqApi.listSequences).mockResolvedValue([]);
      vi.mocked(audiencesApi.listAudiences).mockResolvedValue([
        {
          id: 'aud-1',
          projectId: 'proj-1',
          name: 'Power users',
          predicateJson: {},
          cachedCount: 10,
          cachedAt: null,
          createdAt: '2025-01-01T00:00:00Z',
          updatedAt: '2025-01-01T00:00:00Z',
        },
      ]);
      vi.mocked(templatesApi.listTemplates).mockResolvedValue({
        data: [
          {
            id: 'tpl-a',
            name: 'Welcome',
            isDefault: true,
            brandSnapshot: {},
            slotDefaults: {},
            latestVersion: { html: '', text: '' },
          },
        ],
      });
      const createdSeq = makeSequence({
        id: 'new-seq',
        name: 'My new sequence',
        status: 'draft',
      });
      vi.mocked(seqApi.createSequence).mockResolvedValue(createdSeq);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no sequences found/i)).toBeInTheDocument();
      });

      // Open wizard
      await user.click(screen.getByRole('button', { name: /\+ new sequence/i }));

      // Step 1: audience
      await waitFor(() => {
        expect(screen.getByText('New Sequence')).toBeInTheDocument();
      });
      const nameInput = screen.getByPlaceholderText(/e.g. onboarding drip/i);
      await user.type(nameInput, 'My new sequence');

      // Next
      await user.click(screen.getByRole('button', { name: /next/i }));

      // Step 2: templates
      await waitFor(() => {
        expect(screen.getByText('Welcome')).toBeInTheDocument();
      });
      // Select template
      const templateCheckbox = screen.getByRole('checkbox');
      await user.click(templateCheckbox);
      expect(templateCheckbox).toBeChecked();

      // Next
      await user.click(screen.getByRole('button', { name: /next/i }));

      // Step 3: review
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /create sequence/i })).toBeInTheDocument();
      });

      // Create
      await user.click(screen.getByRole('button', { name: /create sequence/i }));

      await waitFor(() => {
        expect(seqApi.createSequence).toHaveBeenCalledWith(
          'proj-1',
          expect.objectContaining({
            name: 'My new sequence',
            steps: expect.arrayContaining([expect.objectContaining({ templateId: 'tpl-a' })]),
          }),
        );
      });

      // Sequence appears in the list
      await waitFor(() => {
        expect(screen.getByText('My new sequence')).toBeInTheDocument();
      });
    });

    it('wizard renders as a full-screen Sheet at <md (M3)', async () => {
      const user = userEvent.setup();
      vi.mocked(seqApi.listSequences).mockResolvedValue([]);
      vi.mocked(audiencesApi.listAudiences).mockResolvedValue([]);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /\+ new sequence/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /\+ new sequence/i }));

      // The Sheet variant docks a close button labelled "Close new sequence
      // wizard"; the Dialog variant on md+ does not render this affordance.
      // Asserting on the close button pins the mobile branch.
      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: /close new sequence wizard/i }),
        ).toBeInTheDocument();
      });
    });

    it('paid plan: New sequence control is enabled', async () => {
      vi.mocked(seqApi.listSequences).mockResolvedValue([]);
      vi.mocked(authClient.getProjects).mockResolvedValue([makeProject('startup')]);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no sequences found/i)).toBeInTheDocument();
      });

      // Plan resolves to a paid tier → no upgrade notice, create enabled.
      await waitFor(() => {
        expect(authClient.getProjects).toHaveBeenCalled();
      });
      expect(screen.queryByTestId('sequences-upgrade-notice')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /\+ new sequence/i })).toBeEnabled();
    });
  });

  describe('paid-plan gating', () => {
    it('trial plan: shows the upgrade notice and disables the create control', async () => {
      vi.mocked(seqApi.listSequences).mockResolvedValue([]);
      vi.mocked(authClient.getProjects).mockResolvedValue([makeProject('trial')]);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      // Upgrade notice appears once the trial plan resolves.
      await waitFor(() => {
        expect(screen.getByTestId('sequences-upgrade-notice')).toBeInTheDocument();
      });
      expect(screen.getByText(/sequences are a paid feature/i)).toBeInTheDocument();

      // Both create affordances (header + empty-state CTA) are disabled.
      expect(screen.getByRole('button', { name: /\+ new sequence/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /^new sequence$/i })).toBeDisabled();
    });

    it('trial plan: existing sequences stay visible but pause/resume is disabled', async () => {
      vi.mocked(seqApi.listSequences).mockResolvedValue([
        makeSequence({ id: 'seq-a', name: 'Live drip', status: 'active' }),
      ]);
      vi.mocked(authClient.getProjects).mockResolvedValue([makeProject('trial')]);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      // Existing data is not hidden.
      await waitFor(() => {
        expect(screen.getByText('Live drip')).toBeInTheDocument();
      });

      // Read-only: the pause control for the existing sequence is disabled.
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /pause sequence live drip/i })).toBeDisabled();
      });
    });

    it('paid plan: no upgrade notice and pause/resume stays enabled', async () => {
      vi.mocked(seqApi.listSequences).mockResolvedValue([
        makeSequence({ id: 'seq-b', name: 'Paid drip', status: 'active' }),
      ]);
      vi.mocked(authClient.getProjects).mockResolvedValue([makeProject('growing')]);

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Paid drip')).toBeInTheDocument();
      });
      await waitFor(() => {
        expect(authClient.getProjects).toHaveBeenCalled();
      });

      expect(screen.queryByTestId('sequences-upgrade-notice')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /pause sequence paid drip/i })).toBeEnabled();
    });
  });

  describe('new sequence wizard mobile', () => {
    it('step editor at <md exposes a stacked delay + variant card per step', async () => {
      const user = userEvent.setup();
      vi.mocked(seqApi.listSequences).mockResolvedValue([]);
      vi.mocked(audiencesApi.listAudiences).mockResolvedValue([]);
      vi.mocked(templatesApi.listTemplates).mockResolvedValue({
        data: [
          {
            id: 'tpl-x',
            name: 'Day 0 welcome',
            isDefault: true,
            brandSnapshot: {},
            slotDefaults: {},
            latestVersion: { html: '', text: '' },
          },
        ],
      });

      render(
        <MemoryRouter>
          <Sequences />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /\+ new sequence/i })).toBeInTheDocument();
      });
      await user.click(screen.getByRole('button', { name: /\+ new sequence/i }));

      // Step 1 → name
      const nameInput = await screen.findByLabelText(/sequence name/i);
      await user.type(nameInput, 'Mobile sequence');

      await user.click(screen.getByRole('button', { name: /next/i }));

      // Step 2 → pick template
      const tplCheckbox = await screen.findByRole('checkbox');
      await user.click(tplCheckbox);

      await user.click(screen.getByRole('button', { name: /next/i }));

      // Step 3 → stacked editor surfaces a per-step Delay and Variant input.
      await waitFor(() => {
        expect(screen.getByLabelText(/delay \(hours\)/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/variant \(optional\)/i)).toBeInTheDocument();
      });
    });
  });
});
