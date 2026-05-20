import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { HeroVoiceCard } from './hero-voice-card';

const openChat = vi.fn();
const submit = vi.fn();

vi.mock('@/lib/chat-launcher', () => ({
  useChatLauncher: () => ({ openChat, submit }),
}));

describe('HeroVoiceCard', () => {
  beforeEach(() => {
    openChat.mockReset();
    submit.mockReset();
    vi.useRealTimers();
  });

  it('renders headline, mic, and a suggested prompt', () => {
    render(<HeroVoiceCard />);
    expect(screen.getByText('Voice me a campaign.')).toBeTruthy();
    expect(screen.getByLabelText(/Start a voice campaign/)).toBeTruthy();
    // The first suggestion is visible
    expect(screen.getByText(/Send a re-engagement to dormant trial users/)).toBeTruthy();
  });

  it('clicking the mic opens the chat slide-over', () => {
    render(<HeroVoiceCard />);
    const mic = screen.getByLabelText(/Start a voice campaign/);
    fireEvent.click(mic);
    expect(openChat).toHaveBeenCalledTimes(1);
  });

  it('clicking the suggested prompt forwards it to the chat orchestrator', () => {
    render(<HeroVoiceCard />);
    const promptButton = screen.getByLabelText(/Use prompt:/);
    fireEvent.click(promptButton);
    expect(submit).toHaveBeenCalledWith(
      expect.stringMatching(/Send a re-engagement to dormant trial users/),
    );
  });

  it('rotates suggested prompts every 6 seconds', () => {
    vi.useFakeTimers();
    render(<HeroVoiceCard />);
    expect(screen.getByText(/Send a re-engagement to dormant trial users/)).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    // Second prompt in the list
    expect(screen.getByText(/Notify users who haven’t activated in 7 days/)).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.getByText(/Re-onboard users who churned this week/)).toBeTruthy();
  });

  it('pauses rotation on hover', () => {
    vi.useFakeTimers();
    render(<HeroVoiceCard />);
    const card = screen.getByText('Voice me a campaign.').closest('div');
    expect(card).not.toBeNull();
    fireEvent.mouseEnter(card!);
    act(() => {
      vi.advanceTimersByTime(12000);
    });
    // Still showing the first prompt — rotation paused.
    expect(screen.getByText(/Send a re-engagement to dormant trial users/)).toBeTruthy();
  });
});
