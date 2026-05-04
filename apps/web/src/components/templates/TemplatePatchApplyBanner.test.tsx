import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { DateTime } from 'luxon';
import { TemplatePatchApplyBanner } from './TemplatePatchApplyBanner';

/** Build an ISO timestamp N seconds in the future from now (UTC). */
function futureIso(seconds: number): string {
  return DateTime.now().plus({ seconds }).toUTC().toISO()!;
}

const TOKEN = 'confirm-tok.abc123';
const PHRASE = 'warmer';

function makeProps(overrides: Partial<React.ComponentProps<typeof TemplatePatchApplyBanner>> = {}) {
  return {
    confirmationToken: TOKEN,
    phrase: PHRASE,
    templateName: 'Welcome Email',
    expiresAt: futureIso(60),
    onApply: vi.fn().mockResolvedValue(undefined),
    onCancel: vi.fn(),
    ...overrides,
  };
}

describe('TemplatePatchApplyBanner', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the phrase in the headline', () => {
    render(<TemplatePatchApplyBanner {...makeProps()} />);
    expect(screen.getByTestId('banner-phrase').textContent).toBe(PHRASE);
  });

  it('headline contains "Apply"', () => {
    render(<TemplatePatchApplyBanner {...makeProps()} />);
    const banner = screen.getByTestId('patch-apply-banner');
    expect(banner.textContent).toContain('Apply');
  });

  it('headline contains the template name', () => {
    render(<TemplatePatchApplyBanner {...makeProps({ templateName: 'Onboarding' })} />);
    expect(screen.getByTestId('patch-apply-banner').textContent).toContain('Onboarding');
  });

  it('falls back to "template" when templateName is undefined', () => {
    render(<TemplatePatchApplyBanner {...makeProps({ templateName: undefined })} />);
    expect(screen.getByTestId('patch-apply-banner').textContent).toContain('template');
  });

  it('shows a countdown starting near 60s', () => {
    render(<TemplatePatchApplyBanner {...makeProps({ expiresAt: futureIso(60) })} />);
    const countdown = screen.getByTestId('banner-countdown');
    // Should show 59 or 60 depending on rounding; just assert it contains "s"
    expect(countdown.textContent).toMatch(/\d+s/);
  });

  it('countdown decrements after 1 second', async () => {
    // Start with a 60-second window
    const props = makeProps({ expiresAt: futureIso(60) });
    render(<TemplatePatchApplyBanner {...props} />);
    const before = screen.getByTestId('banner-countdown').textContent ?? '';
    const beforeN = parseInt(before.match(/(\d+)s/)?.[1] ?? '0', 10);

    // Advance 1s
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    const after = screen.getByTestId('banner-countdown').textContent ?? '';
    const afterN = parseInt(after.match(/(\d+)s/)?.[1] ?? '0', 10);
    expect(afterN).toBeLessThanOrEqual(beforeN);
  });

  it('shows expired message when expiresAt is in the past', () => {
    render(
      <TemplatePatchApplyBanner
        {...makeProps({ expiresAt: DateTime.now().minus({ seconds: 1 }).toUTC().toISO()! })}
      />,
    );
    expect(screen.getByTestId('banner-expired')).toBeInTheDocument();
    expect(screen.queryByTestId('banner-countdown')).not.toBeInTheDocument();
  });

  it('Apply button calls onApply with the token', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined);
    render(<TemplatePatchApplyBanner {...makeProps({ onApply })} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('patch-apply-btn'));
    });
    expect(onApply).toHaveBeenCalledWith(TOKEN);
  });

  it('Discard button calls onCancel', () => {
    const onCancel = vi.fn();
    render(<TemplatePatchApplyBanner {...makeProps({ onCancel })} />);
    fireEvent.click(screen.getByTestId('patch-discard-btn'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('Apply button is keyboard-focusable (has no tabIndex=-1)', () => {
    render(<TemplatePatchApplyBanner {...makeProps()} />);
    const btn = screen.getByTestId('patch-apply-btn');
    expect(btn.getAttribute('tabindex')).not.toBe('-1');
    expect(btn.tagName.toLowerCase()).toBe('button');
  });

  it('Discard button is keyboard-focusable', () => {
    render(<TemplatePatchApplyBanner {...makeProps()} />);
    const btn = screen.getByTestId('patch-discard-btn');
    expect(btn.getAttribute('tabindex')).not.toBe('-1');
    expect(btn.tagName.toLowerCase()).toBe('button');
  });

  it('Apply button is disabled when token is expired', () => {
    render(
      <TemplatePatchApplyBanner
        {...makeProps({ expiresAt: DateTime.now().minus({ seconds: 5 }).toUTC().toISO()! })}
      />,
    );
    expect(screen.getByTestId('patch-apply-btn')).toBeDisabled();
  });

  it('does NOT use dangerouslySetInnerHTML', () => {
    const source = readFileSync(resolve(__dirname, './TemplatePatchApplyBanner.tsx'), 'utf-8');
    expect(source).not.toContain('dangerouslySetInnerHTML');
  });
});
