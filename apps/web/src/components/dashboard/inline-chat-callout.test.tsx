import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { InlineChatCallout } from './inline-chat-callout';

const submit = vi.fn();
const openChat = vi.fn();

vi.mock('@/lib/chat-launcher', () => ({
  useChatLauncher: () => ({ submit, openChat }),
}));

describe('InlineChatCallout', () => {
  beforeEach(() => {
    submit.mockReset();
    openChat.mockReset();
  });

  it('renders the chat input, mic, ask button, and suggestion chips', () => {
    render(<InlineChatCallout />);
    expect(screen.getByLabelText('Chat input')).toBeTruthy();
    expect(screen.getByLabelText(/Open the assistant/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ask' })).toBeTruthy();
    expect(screen.getByText(/What happened in the last 24 hours/)).toBeTruthy();
  });

  it('typing + submit forwards to chat and opens the slide-over', () => {
    render(<InlineChatCallout />);
    const input = screen.getByLabelText('Chat input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'show pending drafts' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(submit).toHaveBeenCalledWith('show pending drafts');
    expect(openChat).toHaveBeenCalled();
    expect(input.value).toBe('');
  });

  it('Ask button is disabled until the input has non-whitespace text', () => {
    render(<InlineChatCallout />);
    const button = screen.getByRole('button', { name: 'Ask' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Chat input'), { target: { value: '  ' } });
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Chat input'), { target: { value: 'hi' } });
    expect(button.disabled).toBe(false);
  });

  it('clicking a suggestion chip submits it', () => {
    render(<InlineChatCallout />);
    fireEvent.click(screen.getByText('Show pending drafts'));
    expect(submit).toHaveBeenCalledWith('Show pending drafts');
    expect(openChat).toHaveBeenCalled();
  });

  it('clicking the mic opens the assistant', () => {
    render(<InlineChatCallout />);
    fireEvent.click(screen.getByLabelText(/Open the assistant/));
    expect(openChat).toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('"Open full chat →" header link opens the slide-over', () => {
    render(<InlineChatCallout />);
    fireEvent.click(screen.getByText(/Open full chat/));
    expect(openChat).toHaveBeenCalled();
  });
});
