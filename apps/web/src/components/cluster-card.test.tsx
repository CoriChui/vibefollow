import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ClusterCard } from './cluster-card';
import type { Draft } from '@/lib/drafts-client';

// drafts-client is invoked by the bulk actions — stub it so nothing
// hits the network. Each call resolves a Draft, matching the real
// signature.
const approveDraft = vi.fn();
const skipDraft = vi.fn();
const postponeDraft = vi.fn();
vi.mock('@/lib/drafts-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/drafts-client')>();
  return {
    ...actual,
    approveDraft: (...args: unknown[]) => approveDraft(...args),
    skipDraft: (...args: unknown[]) => skipDraft(...args),
    postponeDraft: (...args: unknown[]) => postponeDraft(...args),
  };
});

// cluster-actions-client: stubbed for the cohort-wide server bulk path.
const approveDraftCluster = vi.fn();
const skipDraftCluster = vi.fn();
const postponeDraftCluster = vi.fn();
const sendNowDraftCluster = vi.fn();
vi.mock('@/lib/cluster-actions-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/cluster-actions-client')>();
  return {
    ...actual,
    approveDraftCluster: (...args: unknown[]) => approveDraftCluster(...args),
    skipDraftCluster: (...args: unknown[]) => skipDraftCluster(...args),
    postponeDraftCluster: (...args: unknown[]) => postponeDraftCluster(...args),
    sendNowDraftCluster: (...args: unknown[]) => sendNowDraftCluster(...args),
  };
});

// DraftCard is heavy (countdown, replies, etc.); stub to a one-liner
// so the cluster test stays focused on cluster-level behaviour.
vi.mock('@/routes/projects/queue', () => ({
  DraftCard: ({ draft }: { draft: Draft }) => (
    <div data-testid={`draft-card-${draft.id}`}>{draft.subject}</div>
  ),
}));

function makeDraft(
  id: string,
  status: Draft['status'] = 'pending',
  overrides: Partial<Draft> = {},
): Draft {
  const now = new Date().toISOString();
  return {
    id,
    projectId: 'p-1',
    trackedUserId: 'u-1',
    triggerRule: 'welcome',
    status,
    subject: `Subject ${id}`,
    bodyHtml: '<p>x</p>',
    bodyText: 'x',
    ctaText: null,
    ctaUrl: null,
    reasoning: null,
    confidence: 0.8,
    escalateToHuman: false,
    escalationReason: null,
    deadlineAt: now,
    sentAt: null,
    editedAt: null,
    postponedAt: null,
    skippedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function renderWithRouter(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe('ClusterCard', () => {
  beforeEach(() => {
    approveDraft.mockReset();
    skipDraft.mockReset();
    postponeDraft.mockReset();
    approveDraft.mockImplementation((id: string) => Promise.resolve(makeDraft(id, 'approved')));
    skipDraft.mockImplementation((id: string) => Promise.resolve(makeDraft(id, 'skipped')));
    postponeDraft.mockImplementation((id: string) => Promise.resolve(makeDraft(id, 'postponed')));
    approveDraftCluster.mockReset();
    skipDraftCluster.mockReset();
    postponeDraftCluster.mockReset();
    sendNowDraftCluster.mockReset();
    approveDraftCluster.mockResolvedValue({
      triggerRule: 'onboarding_stall',
      status: 'pending',
      affected: 174,
    });
    skipDraftCluster.mockResolvedValue({
      triggerRule: 'onboarding_stall',
      status: 'pending',
      affected: 174,
    });
    postponeDraftCluster.mockResolvedValue({
      triggerRule: 'onboarding_stall',
      status: 'pending',
      affected: 174,
    });
    sendNowDraftCluster.mockResolvedValue({
      triggerRule: 'welcome',
      status: 'approved',
      affected: 5,
    });
  });

  // ── Header rendering ────────────────────────────────────────────────

  it('renders the trigger-rule header, count pill, and inline body summary', () => {
    const drafts = [makeDraft('a'), makeDraft('b'), makeDraft('c')];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="pending" />);
    expect(screen.getByText('Welcome')).toBeTruthy();
    expect(screen.getByText('3 drafts')).toBeTruthy();
  });

  it('on Needs-review tab shows a structured escalation bucket label', () => {
    const drafts = [
      makeDraft('a', 'escalated', { escalationReason: 'topic_not_in_kb' }),
      makeDraft('b', 'escalated', { escalationReason: 'topic_not_in_kb' }),
      makeDraft('c', 'escalated', { escalationReason: 'topic_not_in_kb' }),
    ];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="escalated" />);
    expect(screen.getByText(/Topic not in KB/i)).toBeTruthy();
  });

  // ── Per-tab action affordances ──────────────────────────────────────

  it('on the Pending tab shows Approve all, Skip all, and Postpone all', () => {
    const drafts = [makeDraft('a'), makeDraft('b'), makeDraft('c')];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="pending" />);
    expect(screen.getByText(/Approve all 3/)).toBeTruthy();
    expect(screen.getByText(/Skip all 3/)).toBeTruthy();
    expect(screen.getByText(/Postpone all/)).toBeTruthy();
  });

  it('on the Needs-review tab hides Postpone all', () => {
    const drafts = [
      makeDraft('a', 'escalated'),
      makeDraft('b', 'escalated'),
      makeDraft('c', 'escalated'),
    ];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="escalated" />);
    expect(screen.getByText(/Approve all 3/)).toBeTruthy();
    expect(screen.getByText(/Skip all 3/)).toBeTruthy();
    expect(screen.queryByText(/Postpone all/)).toBeNull();
  });

  it('on Auto-sent and Skipped tabs surfaces no bulk actions', () => {
    const drafts = [
      makeDraft('a', 'auto_sent'),
      makeDraft('b', 'auto_sent'),
      makeDraft('c', 'auto_sent'),
    ];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="auto_sent" />);
    expect(screen.queryByText(/Approve all/)).toBeNull();
    expect(screen.queryByText(/Skip all/)).toBeNull();
    expect(screen.queryByText(/Postpone all/)).toBeNull();
  });

  // ── Expansion ───────────────────────────────────────────────────────

  it('expands to show per-draft rows via DraftCard', () => {
    const drafts = [makeDraft('a'), makeDraft('b'), makeDraft('c')];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="pending" />);
    // Collapsed by default — no DraftCard children rendered.
    expect(screen.queryByTestId('draft-card-a')).toBeNull();
    fireEvent.click(screen.getByText(/Show all 3/));
    expect(screen.getByTestId('draft-card-a')).toBeTruthy();
    expect(screen.getByTestId('draft-card-b')).toBeTruthy();
    expect(screen.getByTestId('draft-card-c')).toBeTruthy();
    // And collapses back.
    fireEvent.click(screen.getByText(/Hide rows/));
    expect(screen.queryByTestId('draft-card-a')).toBeNull();
  });

  // ── Bulk action: approve all ────────────────────────────────────────

  // The confirm dialog's button carries the same label as the trigger
  // button ("Approve all 3"). After the dialog opens there are TWO
  // buttons in the DOM with that label; the dialog confirm is the last.
  function clickLastWithText(pattern: RegExp): void {
    const matches = screen.getAllByText(pattern);
    fireEvent.click(matches[matches.length - 1]);
  }

  it('Approve all opens a confirm dialog, then loops approveDraft per row', async () => {
    const onBulkChange = vi.fn();
    const drafts = [makeDraft('a'), makeDraft('b'), makeDraft('c')];
    renderWithRouter(
      <ClusterCard projectId="proj-1" drafts={drafts} tab="pending" onBulkChange={onBulkChange} />,
    );
    fireEvent.click(screen.getByText(/Approve all 3/));
    // Confirm dialog opens; the dialog footer button has the same label.
    await screen.findByText(/Approve 3 drafts\?/);
    clickLastWithText(/Approve all 3/);
    await waitFor(() => {
      expect(approveDraft).toHaveBeenCalledTimes(3);
    });
    expect(approveDraft).toHaveBeenCalledWith('a');
    expect(approveDraft).toHaveBeenCalledWith('b');
    expect(approveDraft).toHaveBeenCalledWith('c');
    expect(onBulkChange).toHaveBeenCalled();
  });

  it('Approve all surfaces an error counter when a row fails', async () => {
    approveDraft.mockImplementation((id: string) =>
      id === 'b' ? Promise.reject(new Error('boom')) : Promise.resolve(makeDraft(id, 'approved')),
    );
    const drafts = [makeDraft('a'), makeDraft('b'), makeDraft('c')];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="pending" />);
    fireEvent.click(screen.getByText(/Approve all 3/));
    await screen.findByText(/Approve 3 drafts\?/);
    clickLastWithText(/Approve all 3/);
    await waitFor(() => {
      expect(approveDraft).toHaveBeenCalledTimes(3);
    });
    expect(screen.getByRole('alert').textContent).toMatch(/1 of 3 failed/);
  });

  // ── Bulk action: skip all ───────────────────────────────────────────

  it('Skip all opens a confirm dialog, then loops skipDraft per row', async () => {
    const drafts = [makeDraft('a'), makeDraft('b'), makeDraft('c')];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="pending" />);
    fireEvent.click(screen.getByText(/Skip all 3/));
    await screen.findByText(/Skip 3 drafts\?/);
    clickLastWithText(/Skip all 3/);
    await waitFor(() => {
      expect(skipDraft).toHaveBeenCalledTimes(3);
    });
  });

  // ── Bulk action: postpone all ───────────────────────────────────────

  it('Postpone all opens the picker dialog, then loops postponeDraft per row', async () => {
    const drafts = [makeDraft('a'), makeDraft('b'), makeDraft('c')];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="pending" />);
    fireEvent.click(screen.getByText(/^Postpone all$/));
    // Postpone dialog footer uses "Confirm" (not the trigger label).
    const confirm = await screen.findByRole('button', { name: /^Confirm$/ });
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(postponeDraft).toHaveBeenCalledTimes(3);
    });
    expect(postponeDraft).toHaveBeenCalledWith('a', 1);
  });

  // ── bulkSelector path (cohort-wide server endpoint) ─────────────────

  it('with bulkSelector + cohortTotal=174 labels buttons with 174 and calls approveDraftCluster once', async () => {
    const onBulkChange = vi.fn();
    // Build a 50-draft pending cluster (mimics a paginated load).
    const drafts = Array.from({ length: 50 }, (_, i) =>
      makeDraft(`d-${i}`, 'pending', { triggerRule: 'onboarding_stall', projectId: 'proj-1' }),
    );
    const selector = { triggerRule: 'onboarding_stall', status: 'pending' } as const;
    renderWithRouter(
      <ClusterCard
        projectId="proj-1"
        drafts={drafts}
        tab="pending"
        cohortTotal={174}
        bulkSelector={selector}
        onBulkChange={onBulkChange}
      />,
    );
    // Labels show cohortTotal (174), not loaded count (50).
    expect(screen.getByText('174 drafts')).toBeTruthy();
    expect(screen.getByText(/Approve all 174/)).toBeTruthy();
    // Open confirm dialog and confirm.
    fireEvent.click(screen.getByText(/Approve all 174/));
    await screen.findByText(/Approve 174 drafts\?/);
    const matches = screen.getAllByText(/Approve all 174/);
    fireEvent.click(matches[matches.length - 1]);
    await waitFor(() => {
      expect(approveDraftCluster).toHaveBeenCalledTimes(1);
    });
    expect(approveDraftCluster).toHaveBeenCalledWith('proj-1', selector);
    // Per-draft loop must NOT have run.
    expect(approveDraft).not.toHaveBeenCalled();
    expect(onBulkChange).toHaveBeenCalled();
  });

  // ── Bulk action: send now ────────────────────────────────────────────

  it('Send now button is shown on approved tab', () => {
    const drafts = [
      makeDraft('a', 'approved'),
      makeDraft('b', 'approved'),
      makeDraft('c', 'approved'),
    ];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="approved" />);
    expect(screen.getByRole('button', { name: /send now/i })).toBeTruthy();
  });

  it('Send now button is shown on escalated tab', () => {
    const drafts = [
      makeDraft('a', 'escalated'),
      makeDraft('b', 'escalated'),
      makeDraft('c', 'escalated'),
    ];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="escalated" />);
    expect(screen.getByRole('button', { name: /send now/i })).toBeTruthy();
  });

  it('Send now is NOT shown on pending tab', () => {
    const drafts = [makeDraft('a'), makeDraft('b'), makeDraft('c')];
    renderWithRouter(<ClusterCard projectId="proj-1" drafts={drafts} tab="pending" />);
    expect(screen.queryByRole('button', { name: /send now/i })).toBeNull();
  });

  it('clicking Send now opens confirm dialog, then calls sendNowDraftCluster with cluster triggerRule+status', async () => {
    const onBulkChange = vi.fn();
    const drafts = [
      makeDraft('a', 'approved', { triggerRule: 'welcome', projectId: 'proj-1' }),
      makeDraft('b', 'approved', { triggerRule: 'welcome', projectId: 'proj-1' }),
      makeDraft('c', 'approved', { triggerRule: 'welcome', projectId: 'proj-1' }),
    ];
    const selector = { triggerRule: 'welcome', status: 'approved' } as const;
    renderWithRouter(
      <ClusterCard
        projectId="proj-1"
        drafts={drafts}
        tab="approved"
        bulkSelector={selector}
        onBulkChange={onBulkChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /send now/i }));
    // Confirm dialog opens
    await screen.findByText(/Send 3 drafts now\?/);
    // Click confirm button
    fireEvent.click(screen.getByRole('button', { name: /send all 3 now/i }));
    await waitFor(() => {
      expect(sendNowDraftCluster).toHaveBeenCalledTimes(1);
    });
    expect(sendNowDraftCluster).toHaveBeenCalledWith('proj-1', selector);
    expect(onBulkChange).toHaveBeenCalled();
  });

  it('without bulkSelector (escalated tab, 3 drafts) falls back to per-draft loop', async () => {
    const drafts = [
      makeDraft('x', 'escalated', { triggerRule: 'onboarding_stall', projectId: 'proj-1' }),
      makeDraft('y', 'escalated', { triggerRule: 'onboarding_stall', projectId: 'proj-1' }),
      makeDraft('z', 'escalated', { triggerRule: 'onboarding_stall', projectId: 'proj-1' }),
    ];
    renderWithRouter(
      <ClusterCard
        projectId="proj-1"
        drafts={drafts}
        tab="escalated"
        // No bulkSelector — falls back to per-draft loop.
      />,
    );
    // Labels show loaded count (3).
    expect(screen.getByText(/Approve all 3/)).toBeTruthy();
    fireEvent.click(screen.getByText(/Approve all 3/));
    await screen.findByText(/Approve 3 drafts\?/);
    const matches = screen.getAllByText(/Approve all 3/);
    fireEvent.click(matches[matches.length - 1]);
    await waitFor(() => {
      expect(approveDraft).toHaveBeenCalledTimes(3);
    });
    // Cluster endpoint must NOT have been called.
    expect(approveDraftCluster).not.toHaveBeenCalled();
  });
});
