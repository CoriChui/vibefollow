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
    render(
      <CohortCard
        projectId="p1"
        drafts={[makeDraft('d1'), makeDraft('d2')]}
        renderRecipientRow={(d) => <div data-testid={`recipient-${d.id}`}>{d.subject}</div>}
      />,
    );
    // Meta is rendered across multiple spans for typographic spacing; assert
    // the trigger-rule + recipient-count are both present.
    expect(screen.getByText(/welcome/i)).toBeInTheDocument();
    expect(screen.getByText(/2 recipients/i)).toBeInTheDocument();
    // The body preview strips the opener (first paragraph) — only the shared
    // body shows up.
    expect(screen.getByText(/Shared cohort body that all recipients see/)).toBeInTheDocument();
    expect(screen.queryByText(/Welcome opener line/)).not.toBeInTheDocument();
  });

  it('calls approveCohort when "Approve cohort" is clicked', async () => {
    const user = userEvent.setup();
    const onBulkChange = vi.fn();
    render(
      <CohortCard
        projectId="p1"
        drafts={[makeDraft('d1'), makeDraft('d2')]}
        renderRecipientRow={(d) => <div data-testid={`recipient-${d.id}`}>{d.subject}</div>}
        onBulkChange={onBulkChange}
      />,
    );
    await user.click(screen.getByLabelText('Approve cluster'));
    await waitFor(() => {
      expect(cohortClient.approveCohort).toHaveBeenCalledWith('p1', 'c1');
      expect(onBulkChange).toHaveBeenCalled();
    });
  });

  it('calls skipCohort when "Skip all" is clicked', async () => {
    const user = userEvent.setup();
    render(
      <CohortCard
        projectId="p1"
        drafts={[makeDraft('d1'), makeDraft('d2')]}
        renderRecipientRow={(d) => <div data-testid={`recipient-${d.id}`}>{d.subject}</div>}
      />,
    );
    await user.click(screen.getByLabelText('Skip cluster'));
    await waitFor(() => {
      expect(cohortClient.skipCohort).toHaveBeenCalledWith('p1', 'c1');
    });
  });

  it('expand toggle reveals per-recipient rows via renderRecipientRow', async () => {
    const user = userEvent.setup();
    render(
      <CohortCard
        projectId="p1"
        drafts={[makeDraft('d1'), makeDraft('d2')]}
        renderRecipientRow={(d) => <div data-testid={`recipient-${d.id}`}>{d.subject}</div>}
      />,
    );
    expect(screen.queryByTestId('recipient-d1')).not.toBeInTheDocument();
    // The expand affordance is now a chevron + "Show N" button.
    await user.click(screen.getByRole('button', { name: /Show 2/i }));
    expect(screen.getByTestId('recipient-d1')).toBeInTheDocument();
    expect(screen.getByTestId('recipient-d2')).toBeInTheDocument();
  });

  it('submitting the edit dialog calls editCohort with the patched templates', async () => {
    const user = userEvent.setup();
    render(
      <CohortCard
        projectId="p1"
        drafts={[makeDraft('d1'), makeDraft('d2')]}
        renderRecipientRow={(d) => <div data-testid={`recipient-${d.id}`}>{d.subject}</div>}
      />,
    );
    await user.click(screen.getByLabelText('Edit cluster body'));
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

  it('Send now requires confirmation via the dialog before calling sendCohortNow', async () => {
    const user = userEvent.setup();
    const onBulkChange = vi.fn();
    render(
      <CohortCard
        projectId="p1"
        drafts={[makeDraft('d1'), makeDraft('d2')]}
        renderRecipientRow={(d) => <div data-testid={`recipient-${d.id}`}>{d.subject}</div>}
        onBulkChange={onBulkChange}
      />,
    );

    // Clicking "Send now" opens the confirm dialog — does NOT fire the API yet.
    await user.click(screen.getByLabelText('Send cluster now'));
    expect(cohortClient.sendCohortNow).not.toHaveBeenCalled();
    // Confirm dialog visible
    expect(screen.getByText(/bypassing the autopilot deadline/i)).toBeInTheDocument();

    // Confirming actually fires the endpoint.
    await user.click(screen.getByRole('button', { name: /^Send now$/i }));
    await waitFor(() => {
      expect(cohortClient.sendCohortNow).toHaveBeenCalledWith('p1', 'c1');
      expect(onBulkChange).toHaveBeenCalled();
    });
  });
});
