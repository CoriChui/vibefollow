/**
 * CohortCard unit tests.
 *
 * Five behaviours, ordered from cheapest to most involved:
 *   1. Header renders recipient count + body preview + earliest-deadline line.
 *   2. Approve button calls approveCohort with the cohort id.
 *   3. Skip-all button calls skipCohort with the cohort id.
 *   4. Expand toggle renders per-recipient rows via the parent's renderRow.
 *   5. Edit dialog submit calls editCohort with the patched templates.
 *
 * TZ=UTC enforced by vitest.setup.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Draft } from '@/lib/drafts-client';

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:54676/api' }),
}));

// The compact per-recipient row inside an expanded cluster calls the
// per-draft endpoints (approveDraft / skipDraft) directly. Mock the same
// surface the queue page uses.
vi.mock('@/lib/drafts-client', () => ({
  approveDraft: vi.fn().mockResolvedValue(undefined),
  skipDraft: vi.fn().mockResolvedValue(undefined),
}));

// CompactRecipientRow renders the existing Countdown component from queue.tsx.
// Stub the whole queue module so we don't pull in its heavy dependency graph
// in this unit test.
vi.mock('@/routes/projects/queue', () => ({
  Countdown: ({ draft }: { draft: { id: string; status: string } }) => (
    <span data-testid={`countdown-${draft.id}`}>{draft.status}</span>
  ),
}));

vi.mock('@/lib/cohort-actions-client', () => ({
  approveCohort: vi.fn().mockResolvedValue({ cohortDraftId: 'c1', affected: 2, skipped: 0 }),
  skipCohort: vi.fn().mockResolvedValue({ cohortDraftId: 'c1', affected: 2, skipped: 0 }),
  postponeCohort: vi.fn().mockResolvedValue({ cohortDraftId: 'c1', affected: 2, skipped: 0 }),
  editCohort: vi.fn().mockResolvedValue({ cohortDraftId: 'c1', affected: 2, skipped: 0 }),
  sendCohortNow: vi.fn().mockResolvedValue({ cohortDraftId: 'c1', affected: 2, skipped: 0 }),
  getCohortStats: vi.fn().mockResolvedValue({
    cohortDraftId: 'c1',
    recipients: 2,
    pending: 2,
    sent: 0,
    skipped: 0,
    replies: 0,
  }),
}));

const cohortClient = await import('@/lib/cohort-actions-client');
const { CohortCard } = await import('./cohort-card');

function makeDraft(id: string, overrides: Partial<Draft> = {}): Draft {
  return {
    id,
    projectId: 'p1',
    trackedUserId: `u-${id}`,
    triggerRule: 'welcome',
    status: 'pending',
    subject: `Tessa, your assistant is ready`,
    bodyHtml: '<p>opener</p><p>shared body line</p>',
    bodyText: 'Welcome opener line.\n\nShared cohort body that all recipients see.',
    ctaText: null,
    ctaUrl: null,
    reasoning: null,
    confidence: null,
    escalateToHuman: false,
    escalationReason: null,
    deadlineAt: '2099-12-31T00:00:00Z',
    sentAt: null,
    editedAt: null,
    postponedAt: null,
    skippedAt: null,
    createdAt: '2025-06-01T00:00:00Z',
    updatedAt: '2025-06-01T00:00:00Z',
    cohortDraftId: 'c1',
    ...overrides,
  };
}

describe('CohortCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders recipient count + shared body preview in the header', async () => {
    render(<CohortCard projectId="p1" drafts={[makeDraft('d1'), makeDraft('d2')]} />);
    // Meta is rendered across multiple spans for typographic spacing; assert
    // the trigger-rule + recipient-count are both present.
    expect(screen.getByText(/welcome/i)).toBeInTheDocument();
    expect(screen.getByText(/2 recipients/i)).toBeInTheDocument();
    // The body preview strips the opener (first paragraph) — only the shared
    // body shows up.
    expect(screen.getByText(/Shared cohort body that all recipients see/)).toBeInTheDocument();
    expect(screen.queryByText(/Welcome opener line/)).not.toBeInTheDocument();
  });

  it('calls approveCohort when "Approve cluster" is clicked', async () => {
    const user = userEvent.setup();
    const onBulkChange = vi.fn();
    render(
      <CohortCard
        projectId="p1"
        drafts={[makeDraft('d1'), makeDraft('d2')]}
        onBulkChange={onBulkChange}
      />,
    );
    await user.click(screen.getByLabelText('Approve cluster'));
    await waitFor(() => {
      expect(cohortClient.approveCohort).toHaveBeenCalledWith('p1', 'c1');
      expect(onBulkChange).toHaveBeenCalled();
    });
  });

  it('calls skipCohort when "Skip all" is selected from the More menu', async () => {
    const user = userEvent.setup();
    render(<CohortCard projectId="p1" drafts={[makeDraft('d1'), makeDraft('d2')]} />);
    // Secondary actions now live in a dropdown.
    await user.click(screen.getByLabelText('More cluster actions'));
    await user.click(await screen.findByText(/^Skip all$/));
    await waitFor(() => {
      expect(cohortClient.skipCohort).toHaveBeenCalledWith('p1', 'c1');
    });
  });

  it('expand toggle reveals compact per-recipient rows (name + status + countdown)', async () => {
    const user = userEvent.setup();
    render(<CohortCard projectId="p1" drafts={[makeDraft('d1'), makeDraft('d2')]} />);
    // Names not visible while collapsed (the rendered subject starts with
    // "Tessa, …" — but that's only inside the recipient row).
    expect(screen.queryByTestId('countdown-d1')).not.toBeInTheDocument();
    // The expand affordance is a chevron + "Show N" button.
    await user.click(screen.getByRole('button', { name: /Show 2/i }));
    // Compact rows render name + countdown (countdown is stubbed in this
    // test to assert on the wiring).
    expect(screen.getByTestId('countdown-d1')).toBeInTheDocument();
    expect(screen.getByTestId('countdown-d2')).toBeInTheDocument();
    // Name is extracted from the subject prefix ("Tessa, …" → "Tessa").
    expect(screen.getAllByText('Tessa').length).toBeGreaterThanOrEqual(1);
  });

  it('submitting the edit dialog calls editCohort with the patched templates', async () => {
    const user = userEvent.setup();
    render(<CohortCard projectId="p1" drafts={[makeDraft('d1'), makeDraft('d2')]} />);
    // Edit lives in the More menu now.
    await user.click(screen.getByLabelText('More cluster actions'));
    await user.click(await screen.findByText(/^Edit cluster$/));
    // The dialog is now open; the subject input is prefilled with the
    // exemplar's subject. Replace it via clear + type.
    const subjectInput = screen.getByLabelText('Subject template') as HTMLInputElement;
    await user.clear(subjectInput);
    // userEvent treats `{` as a special key escape; doubling each curly is
    // how you type a literal `{{first_name}}` merge tag through the library.
    await user.type(subjectInput, 'New subject for {{{{first_name}}');

    await user.click(screen.getByRole('button', { name: /Save & re-render/i }));

    await waitFor(() => {
      expect(cohortClient.editCohort).toHaveBeenCalledWith(
        'p1',
        'c1',
        expect.objectContaining({ subjectTemplate: 'New subject for {{first_name}}' }),
      );
    });
  });

  it('shows a "quiet hours · {tz}" hint for recipients in their 22-08 local window', async () => {
    // Pin "now" to 18:00 UTC. Asia/Almaty is UTC+5 → 23:00 local, well
    // inside the 22:00–08:00 quiet window. America/New_York is UTC-4/5 →
    // 13:00 local, NOT in quiet hours.
    //
    // userEvent.setup() interacts poorly with vi.useFakeTimers (internal
    // setTimeouts never advance), so we drive the click via fireEvent.
    const { fireEvent } = await import('@testing-library/react');
    vi.useFakeTimers({ now: new Date('2025-06-15T18:00:00Z') });
    try {
      render(
        <CohortCard
          projectId="p1"
          drafts={[
            makeDraft('d1', { trackedUserTimezone: 'Asia/Almaty' }),
            makeDraft('d2', {
              subject: 'Tara, your assistant is ready',
              trackedUserTimezone: 'America/New_York',
            }),
          ]}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: /Show 2/i }));

      // Almaty recipient shows the hint; New York one does not.
      expect(screen.getByText(/quiet hours · Asia\/Almaty/)).toBeInTheDocument();
      expect(screen.queryByText(/quiet hours · America\/New_York/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders a provider-rejection hint instead of the countdown when lastSendFailureCode is set', async () => {
    const { fireEvent } = await import('@testing-library/react');
    render(
      <CohortCard
        projectId="p1"
        drafts={[
          makeDraft('d1', {
            status: 'approved',
            lastSendFailureCode: 'inactive_recipient',
            lastSendFailureAt: '2026-05-12T20:04:01Z',
          }),
          makeDraft('d2'),
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Show 2/i }));

    // Failure label renders. Countdown for d1 does NOT (it's been replaced).
    expect(screen.getByText('recipient inactive')).toBeInTheDocument();
    expect(screen.queryByTestId('countdown-d1')).not.toBeInTheDocument();
    // d2 still has its countdown — only the failed row swaps it out.
    expect(screen.getByTestId('countdown-d2')).toBeInTheDocument();
  });

  it('Send now (in the More menu) requires confirmation before firing the endpoint', async () => {
    const user = userEvent.setup();
    const onBulkChange = vi.fn();
    render(
      <CohortCard
        projectId="p1"
        drafts={[makeDraft('d1'), makeDraft('d2')]}
        onBulkChange={onBulkChange}
      />,
    );

    // Send now is in the overflow menu, separated from skip by a divider.
    await user.click(screen.getByLabelText('More cluster actions'));
    await user.click(await screen.findByText(/^Send now$/));
    // Menu click opens the confirm dialog — does NOT fire the API yet.
    expect(cohortClient.sendCohortNow).not.toHaveBeenCalled();
    expect(screen.getByText(/bypassing the autopilot deadline/i)).toBeInTheDocument();

    // Confirming actually fires the endpoint.
    await user.click(screen.getByRole('button', { name: /^Send now$/i }));
    await waitFor(() => {
      expect(cohortClient.sendCohortNow).toHaveBeenCalledWith('p1', 'c1');
      expect(onBulkChange).toHaveBeenCalled();
    });
  });
});
