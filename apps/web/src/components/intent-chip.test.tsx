import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { IntentChip, INTENT_LABELS } from './intent-chip';
import type { ReplyIntent } from '@/lib/api-replies';

describe('IntentChip', () => {
  it('renders nothing when intent is null', () => {
    const { container } = render(<IntentChip intent={null} />);
    expect(container.firstChild).toBeNull();
  });

  it.each<[ReplyIntent, string, string]>([
    ['interested', 'Interested', 'green'],
    ['objection', 'Objection', 'amber'],
    ['question', 'Question', 'blue'],
    ['meeting_request', 'Meeting request', 'violet'],
    ['unsubscribe_intent', 'Unsubscribe', 'red'],
    ['support_issue', 'Support issue', 'orange'],
    ['out_of_office', 'Out of office', 'gray'],
    ['other', 'Other', 'slate'],
  ])('intent=%s renders label "%s" with color class containing "%s"', (intent, label, color) => {
    render(<IntentChip intent={intent} />);
    const chip = screen.getByText(label);
    expect(chip).toBeInTheDocument();
    expect(chip.className).toContain(color);
  });

  it('sets data-intent attribute to the intent value', () => {
    render(<IntentChip intent="interested" />);
    const chip = screen.getByText(INTENT_LABELS.interested);
    expect(chip).toHaveAttribute('data-intent', 'interested');
  });

  it('accepts an additional className', () => {
    render(<IntentChip intent="question" className="custom-class" />);
    const chip = screen.getByText(INTENT_LABELS.question);
    expect(chip.className).toContain('custom-class');
  });
});
