import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ReplyDraftPreview } from './reply-draft-preview';
import type { ReplyDraft, ReplyIntent } from '@/lib/api-replies';

function makeDraft(overrides: Partial<ReplyDraft> = {}): ReplyDraft {
  return {
    id: 'draft-1',
    bodyText: 'Hello, thank you for reaching out. We would love to discuss further.',
    bodyHtml: null,
    status: 'pending',
    generatedAt: '2025-06-01T10:00:00Z',
    approvedAt: null,
    providerMessageId: null,
    ...overrides,
  };
}

function makeProps(
  draftOverrides: Partial<ReplyDraft> | null = {},
  intent: ReplyIntent | null = 'interested',
) {
  return {
    draft: draftOverrides === null ? null : makeDraft(draftOverrides),
    intent,
    onApprove: vi.fn().mockResolvedValue(undefined),
    onSkip: vi.fn().mockResolvedValue(undefined),
    onEdit: vi.fn().mockResolvedValue(undefined),
    onRegenerate: vi.fn().mockResolvedValue(undefined),
  };
}

describe('ReplyDraftPreview', () => {
  describe('intent banners', () => {
    it('renders auto-suppressed banner for unsubscribe_intent (no action buttons)', () => {
      render(<ReplyDraftPreview {...makeProps({}, 'unsubscribe_intent')} />);
      expect(screen.getByText(/auto-suppressed; no reply suggested/i)).toBeInTheDocument();
      expect(screen.queryByRole('button')).toBeNull();
    });

    it('renders out-of-office banner for out_of_office (no action buttons)', () => {
      render(<ReplyDraftPreview {...makeProps({}, 'out_of_office')} />);
      expect(screen.getByText(/user out of office; re-evaluate later/i)).toBeInTheDocument();
      expect(screen.queryByRole('button')).toBeNull();
    });
  });

  describe('no draft', () => {
    it('renders generate button when draft is null', () => {
      render(<ReplyDraftPreview {...makeProps(null)} />);
      expect(screen.getByRole('button', { name: /generate draft/i })).toBeInTheDocument();
    });

    it('calls onRegenerate when generate button clicked', async () => {
      const props = makeProps(null);
      render(<ReplyDraftPreview {...props} />);
      fireEvent.click(screen.getByRole('button', { name: /generate draft/i }));
      await waitFor(() => expect(props.onRegenerate).toHaveBeenCalledTimes(1));
    });
  });

  describe('pending status', () => {
    it('renders body text', () => {
      render(<ReplyDraftPreview {...makeProps()} />);
      expect(
        screen.getByText('Hello, thank you for reaching out. We would love to discuss further.'),
      ).toBeInTheDocument();
    });

    it('renders Edit, Approve & Send, Skip, and Regenerate buttons', () => {
      render(<ReplyDraftPreview {...makeProps()} />);
      expect(screen.getByRole('button', { name: /edit draft/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /approve and send/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /skip draft/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /regenerate draft/i })).toBeInTheDocument();
    });

    it('calls onApprove when Approve & Send clicked', async () => {
      const props = makeProps();
      render(<ReplyDraftPreview {...props} />);
      fireEvent.click(screen.getByRole('button', { name: /approve and send/i }));
      await waitFor(() => expect(props.onApprove).toHaveBeenCalledTimes(1));
    });

    it('calls onSkip when Skip clicked', async () => {
      const props = makeProps();
      render(<ReplyDraftPreview {...props} />);
      fireEvent.click(screen.getByRole('button', { name: /skip draft/i }));
      await waitFor(() => expect(props.onSkip).toHaveBeenCalledTimes(1));
    });

    it('calls onRegenerate when Regenerate clicked', async () => {
      const props = makeProps();
      render(<ReplyDraftPreview {...props} />);
      fireEvent.click(screen.getByRole('button', { name: /regenerate draft/i }));
      await waitFor(() => expect(props.onRegenerate).toHaveBeenCalledTimes(1));
    });
  });

  describe('edit mode', () => {
    it('shows textarea pre-filled with current body text when Edit clicked', () => {
      render(<ReplyDraftPreview {...makeProps()} />);
      fireEvent.click(screen.getByRole('button', { name: /edit draft/i }));
      const textarea = screen.getByRole('textbox', { name: /edit draft body/i });
      expect(textarea).toBeInTheDocument();
      expect((textarea as HTMLTextAreaElement).value).toBe(
        'Hello, thank you for reaching out. We would love to discuss further.',
      );
    });

    it('shows Save and Cancel buttons in edit mode', () => {
      render(<ReplyDraftPreview {...makeProps()} />);
      fireEvent.click(screen.getByRole('button', { name: /edit draft/i }));
      expect(screen.getByRole('button', { name: /save draft/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /cancel edit/i })).toBeInTheDocument();
    });

    it('calls onEdit with new body text when Save clicked', async () => {
      const props = makeProps();
      render(<ReplyDraftPreview {...props} />);
      fireEvent.click(screen.getByRole('button', { name: /edit draft/i }));
      const textarea = screen.getByRole('textbox', { name: /edit draft body/i });
      fireEvent.change(textarea, { target: { value: 'Updated body text' } });
      fireEvent.click(screen.getByRole('button', { name: /save draft/i }));
      await waitFor(() => expect(props.onEdit).toHaveBeenCalledWith('Updated body text'));
    });

    it('reverts to read mode on Cancel', () => {
      render(<ReplyDraftPreview {...makeProps()} />);
      fireEvent.click(screen.getByRole('button', { name: /edit draft/i }));
      fireEvent.click(screen.getByRole('button', { name: /cancel edit/i }));
      // Should be back to main buttons
      expect(screen.getByRole('button', { name: /edit draft/i })).toBeInTheDocument();
      expect(screen.queryByRole('textbox')).toBeNull();
    });
  });

  describe('approved status', () => {
    it('shows body text and Sent badge', () => {
      render(
        <ReplyDraftPreview
          {...makeProps({ status: 'approved', approvedAt: '2025-06-02T09:00:00Z' })}
        />,
      );
      expect(
        screen.getByText('Hello, thank you for reaching out. We would love to discuss further.'),
      ).toBeInTheDocument();
      expect(screen.getByText(/sent/i)).toBeInTheDocument();
    });

    it('shows only Regenerate button for approved draft', () => {
      render(
        <ReplyDraftPreview
          {...makeProps({ status: 'approved', approvedAt: '2025-06-02T09:00:00Z' })}
        />,
      );
      const buttons = screen.getAllByRole('button');
      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toHaveAttribute('aria-label', 'Regenerate draft');
    });
  });

  describe('skipped status', () => {
    it('shows body text and Skipped badge', () => {
      render(<ReplyDraftPreview {...makeProps({ status: 'skipped' })} />);
      expect(
        screen.getByText('Hello, thank you for reaching out. We would love to discuss further.'),
      ).toBeInTheDocument();
      expect(screen.getByText('Skipped')).toBeInTheDocument();
    });

    it('shows only Regenerate button for skipped draft', () => {
      render(<ReplyDraftPreview {...makeProps({ status: 'skipped' })} />);
      const buttons = screen.getAllByRole('button');
      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toHaveAttribute('aria-label', 'Regenerate draft');
    });
  });

  describe('superseded status', () => {
    it('renders superseded note', () => {
      render(<ReplyDraftPreview {...makeProps({ status: 'superseded' })} />);
      expect(screen.getByText(/superseded — see latest below/i)).toBeInTheDocument();
    });

    it('shows no action buttons for superseded draft', () => {
      render(<ReplyDraftPreview {...makeProps({ status: 'superseded' })} />);
      expect(screen.queryByRole('button')).toBeNull();
    });
  });

  describe('in-flight state', () => {
    it('disables buttons while approve is in-flight', async () => {
      let resolve!: () => void;
      const onApprove = vi.fn().mockReturnValue(new Promise<void>((r) => (resolve = r)));
      const props = { ...makeProps(), onApprove };
      render(<ReplyDraftPreview {...props} />);

      const approveBtn = screen.getByRole('button', { name: /approve and send/i });
      fireEvent.click(approveBtn);

      // Button should show sending state
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /approve and send/i })).toBeDisabled();
      });

      resolve();
    });
  });
});
