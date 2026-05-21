/**
 * HeroVoiceCard tests — post-2026-05-21 hold-to-talk refactor.
 *
 * The mic button now uses press-and-hold (mousedown/mouseup). The
 * VoiceCampaignModal was retired — the card itself owns the
 * recording → transcribing → confirm state machine inline.
 *
 * useVoiceRecording is mocked here because MediaRecorder + SSE
 * transcription aren't available in jsdom; the hook's behaviour is
 * covered by its own unit tests once we add them.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const openChat = vi.fn();
const submit = vi.fn();

vi.mock('@/lib/chat-launcher', () => ({
  useChatLauncher: () => ({ openChat, submit }),
}));

// Mock the recording hook — return an inert idle state.
vi.mock('@/hooks/useVoiceRecording', () => ({
  useVoiceRecording: () => ({
    phase: 'idle',
    interim: '',
    elapsedMs: 0,
    error: null,
    bind: {
      onMouseDown: vi.fn(),
      onMouseUp: vi.fn(),
      onMouseLeave: vi.fn(),
      onTouchStart: vi.fn(),
      onTouchEnd: vi.fn(),
      onTouchCancel: vi.fn(),
    },
    resetError: vi.fn(),
  }),
}));

const { HeroVoiceCard } = await import('./hero-voice-card');

describe('HeroVoiceCard', () => {
  beforeEach(() => {
    openChat.mockReset();
    submit.mockReset();
    vi.useRealTimers();
  });

  it('renders headline, hold-to-talk mic, and a suggested prompt', () => {
    render(<HeroVoiceCard />);
    // The headline's trailing period is rendered in a separate <span>
    // (brand-spark colour) — accessible-name calc inserts whitespace
    // between inline siblings, so we match by regex.
    expect(screen.getByRole('heading', { name: /Voice me a campaign\s*\.?/ })).toBeTruthy();
    expect(screen.getByLabelText(/Press and hold to record a campaign/)).toBeTruthy();
    expect(screen.getByText(/Send a re-engagement to dormant trial users/)).toBeTruthy();
  });

  it('mic is press-and-hold, not click (no plain onClick handler)', () => {
    render(<HeroVoiceCard />);
    const mic = screen.getByLabelText(/Press and hold to record a campaign/);
    // Clicking does nothing — the hook owns mousedown/mouseup. Confirm
    // openChat was NOT called by a click (it would have been in the
    // pre-2026-05-21 modal flow).
    fireEvent.click(mic);
    expect(openChat).not.toHaveBeenCalled();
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
    expect(screen.getByText(/Notify users who haven’t activated in 7 days/)).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.getByText(/Re-onboard users who churned this week/)).toBeTruthy();
  });

  it('pauses rotation on hover', () => {
    vi.useFakeTimers();
    render(<HeroVoiceCard />);
    const card = screen.getByRole('heading', { name: /Voice me a campaign\s*\.?/ }).closest('div');
    expect(card).not.toBeNull();
    fireEvent.mouseEnter(card!);
    act(() => {
      vi.advanceTimersByTime(12000);
    });
    expect(screen.getByText(/Send a re-engagement to dormant trial users/)).toBeTruthy();
  });
});
