import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { VoiceCampaignConfirmationCard } from './voice-campaign-confirmation-card';
import type { VoiceCampaignProposal, VoiceCampaignFireResult } from '@/lib/voice-campaign-client';

const fireVoiceCampaign = vi.fn();
vi.mock('@/lib/voice-campaign-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/voice-campaign-client')>(
    '@/lib/voice-campaign-client',
  );
  return {
    ...actual,
    fireVoiceCampaign: (...args: unknown[]) => fireVoiceCampaign(...args),
  };
});

function makeProposal(overrides: Partial<VoiceCampaignProposal> = {}): VoiceCampaignProposal {
  return {
    audience: {
      matchExisting: { audienceId: 'aud-1', name: 'Dormant Trial Users' },
      estimatedSize: 47,
    },
    sequence: {
      name: 'Re-engagement',
      steps: [
        { stepNumber: 1, delayHours: 0, subject: 'We miss you', body: 'Come back?' },
        { stepNumber: 2, delayHours: 72, subject: '50% off', body: 'A nudge.' },
      ],
    },
    oneShotInferred: true,
    confidence: 0.87,
    reasoning: 'Matched Dormant Trial Users by name; one-shot inferred from "send".',
    ...overrides,
  };
}

const fireResult: VoiceCampaignFireResult = {
  sequenceId: 'seq-99',
  audienceId: 'aud-1',
  status: 'fired',
  draftsCreated: 47,
  firstSendEarliest: '2026-05-22T15:00:00.000Z',
  note: '47 drafts queued.',
};

describe('VoiceCampaignConfirmationCard', () => {
  const onComplete = vi.fn();
  const onRetry = vi.fn();
  const onCancel = vi.fn();

  beforeEach(() => {
    fireVoiceCampaign.mockReset();
    onComplete.mockReset();
    onRetry.mockReset();
    onCancel.mockReset();
  });

  function renderCard(
    props: Partial<React.ComponentProps<typeof VoiceCampaignConfirmationCard>> = {},
  ) {
    return render(
      <VoiceCampaignConfirmationCard
        projectId="p-1"
        transcript="Send a re-engagement to dormant trial users."
        proposal={makeProposal()}
        onComplete={onComplete}
        onRetry={onRetry}
        onCancel={onCancel}
        {...props}
      />,
    );
  }

  it('renders the transcript, audience name, member count, and step subjects', () => {
    renderCard();
    expect(screen.getByText(/Send a re-engagement to dormant trial users/)).toBeTruthy();
    expect(screen.getByText('Dormant Trial Users')).toBeTruthy();
    expect(screen.getByText(/~47 users will receive this/)).toBeTruthy();
    expect(screen.getByText('We miss you')).toBeTruthy();
    expect(screen.getByText('50% off')).toBeTruthy();
  });

  it('clicking ✎ Edit & retry calls onRetry', () => {
    renderCard();
    fireEvent.click(screen.getByText(/Edit/));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('expanding a step shows the editable subject and body', () => {
    renderCard();
    // Step 2 — click its header to expand
    const stepHeader = screen.getByText('50% off').closest('button');
    fireEvent.click(stepHeader!);
    expect(screen.getByLabelText('Step 2 subject')).toBeTruthy();
    expect(screen.getByLabelText('Step 2 body')).toBeTruthy();
  });

  it('toggling "Save as recurring" flips the oneShot flag sent to fireVoiceCampaign', async () => {
    fireVoiceCampaign.mockResolvedValue(fireResult);
    renderCard();
    fireEvent.click(screen.getByLabelText('Save as recurring sequence'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & queue drafts/ }));
    await waitFor(() => {
      expect(fireVoiceCampaign).toHaveBeenCalled();
      const args = fireVoiceCampaign.mock.calls[0] as [string, { oneShot: boolean }];
      expect(args[1].oneShot).toBe(false);
    });
  });

  it('confirm fires fireVoiceCampaign with the (possibly edited) payload and calls onComplete', async () => {
    fireVoiceCampaign.mockResolvedValue(fireResult);
    renderCard();
    // Step 1 is expanded by default. Edit its subject in place.
    fireEvent.change(screen.getByLabelText('Step 1 subject'), {
      target: { value: 'New subject' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm & queue drafts/ }));

    await waitFor(() => {
      expect(fireVoiceCampaign).toHaveBeenCalledTimes(1);
      const args = fireVoiceCampaign.mock.calls[0] as [
        string,
        { steps: Array<{ subject: string }>; audience: { audienceId: string } },
      ];
      expect(args[0]).toBe('p-1');
      expect(args[1].audience.audienceId).toBe('aud-1');
      expect(args[1].steps[0].subject).toBe('New subject');
    });
    expect(onComplete).toHaveBeenCalledWith(fireResult);
  });

  it('surfaces a server error when fireVoiceCampaign rejects', async () => {
    fireVoiceCampaign.mockRejectedValue(new Error('audience_not_in_project'));
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: /Confirm & queue drafts/ }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('audience_not_in_project');
    });
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('disables Confirm when the audience matches 0 users', () => {
    renderCard({
      proposal: makeProposal({
        audience: {
          matchExisting: { audienceId: 'aud-1', name: 'Empty audience' },
          estimatedSize: 0,
        },
      }),
    });
    const confirm = screen.getByRole('button', { name: /Confirm & queue drafts/ });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
  });

  it('refuses confirm when no matchExisting audience was returned', async () => {
    renderCard({
      proposal: makeProposal({
        audience: {
          newCriteria: { name: 'New', filterExpression: 'event:trial_signup' },
          estimatedSize: 30,
        },
      }),
    });
    // matchExisting is missing → CTA is disabled.
    const confirm = screen.getByRole('button', { name: /Confirm & queue drafts/ });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
  });

  it('"Why?" toggle reveals the parser reasoning verbatim', () => {
    renderCard();
    expect(screen.queryByText(/Matched Dormant Trial Users by name/)).toBeNull();
    fireEvent.click(screen.getByText(/Why\?/));
    expect(screen.getByText(/Matched Dormant Trial Users by name/)).toBeTruthy();
  });
});
