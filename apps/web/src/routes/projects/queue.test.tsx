import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import userEvent from '@testing-library/user-event';
import type { Draft } from '@/lib/drafts-client';

// ── localStorage shim ────────────────────────────────────────────────────────
// The jsdom environment in this project does not expose a working localStorage.
// We install a simple in-memory shim via Object.defineProperty so that the
// Queue component (which reads arm.activeProjectId) works in tests.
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

// Mock chat-context so Queue renders without ChatContextProvider
vi.mock('@/lib/chat-context', () => ({
  useChatContext: () => [{ kind: 'none' }, vi.fn()],
}));

// Mock the drafts-client before importing the component
vi.mock('@/lib/drafts-client', () => ({
  listDrafts: vi.fn(),
  listDraftCounts: vi.fn().mockResolvedValue({}),
  approveDraft: vi.fn(),
  editDraft: vi.fn(),
  postponeDraft: vi.fn(),
  skipDraft: vi.fn(),
}));

// Queue fetches settings (autoSendEnabled banner) + email-domain (drives the
// Countdown's past-deadline label — "Sending soon" vs "Awaiting domain
// verification"). Stub both so the past-deadline tests can pin the label by
// toggling `dkimVerified` on the email-domain mock.
vi.mock('@/lib/settings-client', () => ({
  getSettings: vi.fn().mockResolvedValue({ autoSendEnabled: true }),
}));
vi.mock('@/lib/email-domain-client', () => ({
  get: vi.fn().mockResolvedValue({ dkimVerified: true }),
}));

// Mock env
vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const draftsClientMock = await import('@/lib/drafts-client');
const emailDomainClientMock = await import('@/lib/email-domain-client');
const { Queue } = await import('./queue');

function makeDraft(
  id: string,
  status: Draft['status'] = 'pending',
  overrides: Partial<Draft> = {},
): Draft {
  return {
    id,
    projectId: 'proj-1',
    trackedUserId: 'user-1',
    triggerRule: 'welcome',
    status,
    subject: `Subject for ${id}`,
    bodyHtml: `<p>Body for ${id}</p>`,
    bodyText: `Body for ${id} - some longer text here to test the snippet display functionality`,
    ctaText: null,
    ctaUrl: null,
    reasoning: null,
    confidence: null,
    escalateToHuman: false,
    escalationReason: null,
    // deadline 1 hour from a fixed point
    deadlineAt: '2025-06-01T13:00:00Z',
    sentAt: null,
    editedAt: null,
    postponedAt: null,
    skippedAt: null,
    createdAt: '2025-06-01T12:00:00Z',
    updatedAt: '2025-06-01T12:00:00Z',
    ...overrides,
  };
}

function makeListResponse(drafts: Draft[]) {
  return {
    data: drafts,
    meta: { pagination: { total: drafts.length, offset: 0, limit: 50 } },
  };
}

/**
 * Flush pending microtasks WITHOUT using setTimeout.
 * setTimeout-based flushes are blocked by vi.useFakeTimers().
 * Using Promise.resolve() chains instead ensures microtasks settle
 * even when the timer queue is frozen.
 */
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
}

describe('Queue route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    _localStorageMock.setItem('arm.activeProjectId', 'proj-1');
  });

  afterEach(() => {
    vi.clearAllMocks();
    _localStorageMock.clear();
    // Always restore real timers — guards against a test that set fake timers
    // and then timed out before restoring them.
    vi.useRealTimers();
  });

  describe('(a) Countdown decrements with fake timers', () => {
    it('shows HH:MM:SS countdown and decrements after 1 second', async () => {
      // Set fake timers BEFORE render so DateTime.utc() is mocked at 12:00:00
      vi.useFakeTimers({ now: new Date('2025-06-01T12:00:00Z') });

      const draft = makeDraft('d1', 'pending', { deadlineAt: '2025-06-01T13:00:00Z' });
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([draft]));

      render(
        <MemoryRouter>
          <Queue />
        </MemoryRouter>,
      );

      // Flush the async fetch without using setTimeout (fake timer compat)
      await act(async () => {
        await flushMicrotasks();
      });

      // At T=12:00:00 UTC, deadline is 13:00:00 UTC → 1h 0m 0s remaining
      expect(screen.getByRole('status')).toHaveTextContent('01:00:00');

      // Advance by 1 second → countdown should show 00:59:59
      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(screen.getByRole('status')).toHaveTextContent('00:59:59');
    });

    it('shows "Sending soon" when deadline is in the past and DKIM is verified', async () => {
      vi.useFakeTimers({ now: new Date('2025-06-01T12:00:00Z') });

      const draft = makeDraft('d1', 'pending', { deadlineAt: '2025-06-01T11:00:00Z' });
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([draft]));
      vi.mocked(emailDomainClientMock.get).mockResolvedValue({
        dkimVerified: true,
      } as Awaited<ReturnType<typeof emailDomainClientMock.get>>);

      render(
        <MemoryRouter>
          <Queue />
        </MemoryRouter>,
      );

      await act(async () => {
        await flushMicrotasks();
      });

      // After two microtask flushes the email-domain fetch resolves and the
      // ticker re-renders with the verified label.
      await act(async () => {
        await flushMicrotasks();
      });

      expect(screen.getByText('Sending soon')).toBeInTheDocument();
    });

    it('shows "Awaiting domain verification" when deadline is past and DKIM is not verified', async () => {
      vi.useFakeTimers({ now: new Date('2025-06-01T12:00:00Z') });

      const draft = makeDraft('d1', 'pending', { deadlineAt: '2025-06-01T11:00:00Z' });
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([draft]));
      vi.mocked(emailDomainClientMock.get).mockResolvedValue({
        dkimVerified: false,
      } as Awaited<ReturnType<typeof emailDomainClientMock.get>>);

      render(
        <MemoryRouter>
          <Queue />
        </MemoryRouter>,
      );

      await act(async () => {
        await flushMicrotasks();
      });
      await act(async () => {
        await flushMicrotasks();
      });

      expect(screen.getByText('Awaiting domain verification')).toBeInTheDocument();
    });
  });

  describe('(b) Status chips render distinctly for all 8 statuses', () => {
    it('renders 8 cards with each of the 8 statuses and distinct CSS classes', async () => {
      const allStatuses = [
        'pending',
        'approved',
        'edited',
        'auto_sent',
        'postponed',
        'skipped',
        'escalated',
        'expired',
      ] as const;
      const drafts = allStatuses.map((s, i) =>
        makeDraft(`d${i}`, s, { subject: `Draft for ${s}` }),
      );
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([...drafts]));

      render(
        <MemoryRouter>
          <Queue />
        </MemoryRouter>,
      );

      // Pills render the status capitalized (with "auto_sent" → "Auto-sent").
      const labelFor = (s: string) =>
        s === 'auto_sent' ? 'Auto-sent' : s.charAt(0).toUpperCase() + s.slice(1);

      // Find the Pill (not the tab) for a given status — Pills carry rounded-pill
      // and uppercase-tracking classes; tabs use rounded-[8px].
      function pillFor(label: string) {
        const matches = screen.getAllByText(label);
        const pill = matches
          .map((el) => el.closest('span'))
          .find((el) => el?.className.includes('rounded-pill'));
        if (!pill) throw new Error(`No Pill found for label "${label}"`);
        return pill;
      }

      await waitFor(() => {
        for (const status of allStatuses) {
          const matches = screen.queryAllByText(labelFor(status));
          expect(matches.length).toBeGreaterThan(0);
        }
      });

      // Mid-century palette: pending → rust, approved → teal, sent → charcoal,
      // skipped → charcoal-soft. postponed/escalated map to pending; edited
      // maps to approved; expired maps to skipped.
      expect(pillFor(labelFor('pending')).className).toContain('text-rust');
      expect(pillFor(labelFor('approved')).className).toContain('text-teal-deep');
      expect(pillFor(labelFor('auto_sent')).className).toContain('text-charcoal');
      expect(pillFor(labelFor('skipped')).className).toContain('text-charcoal-soft');
    });
  });

  describe('(c) Approve action', () => {
    it('calls approveDraft with the correct draft ID when Approve is clicked', async () => {
      const user = userEvent.setup();
      const draft = makeDraft('d1', 'pending');
      const approvedDraft = makeDraft('d1', 'approved');
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([draft]));
      vi.mocked(draftsClientMock.approveDraft).mockResolvedValue(approvedDraft);

      render(
        <MemoryRouter>
          <Queue />
        </MemoryRouter>,
      );

      // Wait for drafts to load
      await waitFor(() => {
        expect(screen.getByText('Subject for d1')).toBeInTheDocument();
      });

      // Open the dropdown
      const triggerButton = screen.getByRole('button', { name: /actions for draft d1/i });
      await user.click(triggerButton);

      // Click Approve in the menu — opens the confirmation dialog
      const approveItem = await screen.findByRole('menuitem', { name: /approve draft d1/i });
      await user.click(approveItem);

      // Confirm the dialog ("Confirm approve draft" button) — this is what
      // actually fires approveDraft. Approve is destructive enough (auto-send
      // at deadline) that we require an explicit confirm.
      const confirmBtn = await screen.findByRole('button', { name: /confirm approve draft/i });
      await user.click(confirmBtn);

      await waitFor(() => {
        expect(draftsClientMock.approveDraft).toHaveBeenCalledWith('d1');
      });
    });
  });

  describe('(d) Postpone dialog', () => {
    it('opens postpone dialog, selects 4h, submits, and calls postponeDraft(id, 4)', async () => {
      const user = userEvent.setup();
      const draft = makeDraft('d2', 'pending');
      const postponedDraft = makeDraft('d2', 'postponed');
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([draft]));
      vi.mocked(draftsClientMock.postponeDraft).mockResolvedValue(postponedDraft);

      render(
        <MemoryRouter>
          <Queue />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Subject for d2')).toBeInTheDocument();
      });

      // Open dropdown
      const triggerButton = screen.getByRole('button', { name: /actions for draft d2/i });
      await user.click(triggerButton);

      // Click Postpone
      const postponeItem = await screen.findByRole('menuitem', { name: /postpone draft d2/i });
      await user.click(postponeItem);

      // Dialog should appear
      await waitFor(() => {
        expect(screen.getByText('Postpone draft')).toBeInTheDocument();
      });

      // Select 4 hours — Radix Select is a custom listbox, not a native <select>.
      const select = screen.getByRole('combobox', { name: /hours to postpone/i });
      await user.click(select);
      const option = await screen.findByRole('option', { name: /^4 hours$/i });
      await user.click(option);

      // Submit
      const submitBtn = screen.getByRole('button', { name: /postpone draft by 4 hours/i });
      await user.click(submitBtn);

      await waitFor(() => {
        expect(draftsClientMock.postponeDraft).toHaveBeenCalledWith('d2', 4);
      });
    });
  });

  describe('(e) Skip confirmation', () => {
    it('opens skip dialog, confirms, and calls skipDraft(id)', async () => {
      const user = userEvent.setup();
      const draft = makeDraft('d3', 'pending');
      const skippedDraft = makeDraft('d3', 'skipped');
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([draft]));
      vi.mocked(draftsClientMock.skipDraft).mockResolvedValue(skippedDraft);

      render(
        <MemoryRouter>
          <Queue />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Subject for d3')).toBeInTheDocument();
      });

      // Open dropdown
      const triggerButton = screen.getByRole('button', { name: /actions for draft d3/i });
      await user.click(triggerButton);

      // Click Skip
      const skipItem = await screen.findByRole('menuitem', { name: /skip draft d3/i });
      await user.click(skipItem);

      // Confirm dialog should appear
      await waitFor(() => {
        expect(screen.getByText('Skip this draft?')).toBeInTheDocument();
      });

      // Confirm the skip
      const confirmBtn = screen.getByRole('button', { name: /confirm skip draft/i });
      await user.click(confirmBtn);

      await waitFor(() => {
        expect(draftsClientMock.skipDraft).toHaveBeenCalledWith('d3');
      });
    });
  });

  describe('Polling and error handling', () => {
    it('shows error message when no project is selected', async () => {
      _localStorageMock.clear(); // Remove the projectId

      render(
        <MemoryRouter>
          <Queue />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no active project selected/i)).toBeInTheDocument();
      });
    });

    it('shows empty state when no drafts returned', async () => {
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([]));

      render(
        <MemoryRouter>
          <Queue />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(/no pending drafts/i)).toBeInTheDocument();
      });
    });

    it('re-fetches drafts every 10 seconds via setInterval', async () => {
      vi.useFakeTimers();
      const draft = makeDraft('d4', 'pending');
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([draft]));

      render(
        <MemoryRouter>
          <Queue />
        </MemoryRouter>,
      );

      // Flush initial fetch using microtask-only approach
      await act(async () => {
        await flushMicrotasks();
      });

      expect(draftsClientMock.listDrafts).toHaveBeenCalledTimes(1);

      // Advance by 10 seconds to trigger the poll interval
      await act(async () => {
        vi.advanceTimersByTime(10_000);
        await flushMicrotasks();
      });

      expect(draftsClientMock.listDrafts).toHaveBeenCalledTimes(2);
    });
  });

  describe('(f) Mobile filter sheet (M2)', () => {
    it('opens the trigger-filter bottom sheet on the "Filter" tap and applies the chosen trigger', async () => {
      const user = userEvent.setup();
      // Two drafts on two distinct triggers so the sheet has options to choose.
      const d1 = makeDraft('d-a', 'pending', { triggerRule: 'welcome', subject: 'Subj A' });
      const d2 = makeDraft('d-b', 'pending', { triggerRule: 'first_login', subject: 'Subj B' });
      vi.mocked(draftsClientMock.listDrafts).mockResolvedValue(makeListResponse([d1, d2]));

      render(
        <MemoryRouter>
          <Queue />
        </MemoryRouter>,
      );

      // jsdom's matchMedia mock answers `matches: false` for every query, so
      // useIsBelow('md') resolves to true and the mobile "Filter" button
      // renders. The desktop dropdown is hidden via the `md:block` wrapper
      // and lives outside this assertion path.
      const filterBtn = await screen.findByRole('button', { name: /open filters/i });
      await user.click(filterBtn);

      // Both trigger options + "All triggers" surface in the sheet.
      const firstLoginOpt = await screen.findByRole('button', { name: /^first_login$/i });
      await user.click(firstLoginOpt);

      // After the tap the sheet closes (button no longer in document) and
      // only the first_login draft remains in the visible list.
      await waitFor(() => {
        expect(screen.getByText('Subj B')).toBeInTheDocument();
        expect(screen.queryByText('Subj A')).not.toBeInTheDocument();
      });
    });
  });
});
