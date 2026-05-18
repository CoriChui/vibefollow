/**
 * MobileChatDock — persistent floating dock for the <md chat surface.
 *
 * Behaviour under test:
 *  - Renders only at <md; renders null at md+ so desktop chrome is preserved.
 *  - Tapping the dock opens the chat sheet via the chat-launcher context
 *    AND focuses the dock's input field.
 *  - Pressing Enter / clicking Send fires `submit(text)` on the launcher —
 *    the same code path the in-sheet composer used at M4, so the dock and
 *    sheet share one chat session.
 *  - Subscribes to `useVisualViewport`: when the iOS Safari virtual keyboard
 *    opens, the dock translates up by the occluded pixel count so it never
 *    sits behind the keyboard.
 *  - aria-label "Open Vibefollow chat" on the wrapping region.
 *  - The input field is an `<Input>` primitive (not a raw `<input>`), per
 *    the form-element rule in apps/web/CLAUDE.md.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ChatLauncherProvider, useChatLauncher } from '@/lib/chat-launcher';
import { MobileChatDock } from './mobile-chat-dock';

// Mock viewport hooks so each test can independently flip breakpoint +
// simulate the iOS Safari virtual keyboard.
vi.mock('@/lib/viewport', () => ({
  useIsBelow: vi.fn(),
  useVisualViewport: vi.fn(),
}));

const { useIsBelow, useVisualViewport } = await import('@/lib/viewport');

function renderDock(): ReturnType<typeof render> {
  return render(
    <ChatLauncherProvider>
      <MobileChatDock />
    </ChatLauncherProvider>,
  );
}

describe('MobileChatDock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useIsBelow).mockReturnValue(true);
    vi.mocked(useVisualViewport).mockReturnValue({ height: 812, offsetTop: 0 });
    // window.innerHeight controls the keyboard-inset calculation. Default
    // to a closed-keyboard state; specific tests override this.
    Object.defineProperty(window, 'innerHeight', {
      value: 812,
      writable: true,
      configurable: true,
    });
  });

  it('renders at <md with the input + send + mic affordances', () => {
    renderDock();
    expect(screen.getByTestId('mobile-chat-dock')).toBeInTheDocument();
    expect(screen.getByLabelText('Chat message input')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send message/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start dictation/i })).toBeInTheDocument();
  });

  it('renders null at md+ (desktop keeps the existing launcher)', () => {
    vi.mocked(useIsBelow).mockReturnValue(false);
    renderDock();
    expect(screen.queryByTestId('mobile-chat-dock')).not.toBeInTheDocument();
  });

  it('exposes aria-label "Open Vibefollow chat" on the wrapping region', () => {
    renderDock();
    const region = screen.getByLabelText('Open Vibefollow chat');
    expect(region).toBeInTheDocument();
    expect(region.tagName).toBe('DIV');
  });

  it('uses the `<Input>` primitive (single-line type=text), not a native input', () => {
    renderDock();
    const input = screen.getByLabelText('Chat message input');
    expect(input.tagName).toBe('INPUT');
    // The form-element rule allows native `<input>` only inside the
    // ui/* primitive shells. The `<Input>` primitive's signature renders
    // a single-line text input — this assertion catches accidental
    // regressions to `<textarea>` or a raw input wrapper.
    expect(input).toHaveAttribute('type', 'text');
  });

  it('clicking the dock background opens the chat sheet via the launcher', () => {
    let openedFromHook = false;
    function Probe() {
      const { open } = useChatLauncher();
      openedFromHook = open;
      return null;
    }
    render(
      <ChatLauncherProvider>
        <MobileChatDock />
        <Probe />
      </ChatLauncherProvider>,
    );
    const dock = screen.getByTestId('mobile-chat-dock');
    fireEvent.click(dock);
    expect(openedFromHook).toBe(true);
  });

  it('focusing the input opens the chat sheet too', () => {
    let openedFromHook = false;
    function Probe() {
      const { open } = useChatLauncher();
      openedFromHook = open;
      return null;
    }
    render(
      <ChatLauncherProvider>
        <MobileChatDock />
        <Probe />
      </ChatLauncherProvider>,
    );
    const input = screen.getByLabelText('Chat message input');
    fireEvent.focus(input);
    expect(openedFromHook).toBe(true);
  });

  it('clicking Send forwards the text through the launcher submit handler', async () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    function Wire() {
      const { registerSubmit } = useChatLauncher();
      // Register on mount; this is the same contract <ChatSlideOver> uses
      // in production so the dock fires into the SAME chat session.
      registerSubmit(handler);
      return null;
    }
    render(
      <ChatLauncherProvider>
        <Wire />
        <MobileChatDock />
      </ChatLauncherProvider>,
    );

    const input = screen.getByLabelText('Chat message input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'how many drafts today?' } });
    const sendBtn = screen.getByRole('button', { name: /send message/i });

    await act(async () => {
      fireEvent.click(sendBtn);
    });

    expect(handler).toHaveBeenCalledWith('how many drafts today?');
    // Draft state is cleared after submit so the dock is ready for the
    // next message.
    expect(input.value).toBe('');
  });

  it('pressing Enter submits (same code path as the in-sheet input)', async () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    function Wire() {
      const { registerSubmit } = useChatLauncher();
      registerSubmit(handler);
      return null;
    }
    render(
      <ChatLauncherProvider>
        <Wire />
        <MobileChatDock />
      </ChatLauncherProvider>,
    );

    const input = screen.getByLabelText('Chat message input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'show me the queue' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    });

    expect(handler).toHaveBeenCalledWith('show me the queue');
  });

  it('Send button is disabled until the input has non-whitespace content', () => {
    renderDock();
    const sendBtn = screen.getByRole('button', { name: /send message/i });
    expect(sendBtn).toBeDisabled();

    const input = screen.getByLabelText('Chat message input');
    fireEvent.change(input, { target: { value: '   ' } });
    // Whitespace-only still counts as empty.
    expect(sendBtn).toBeDisabled();

    fireEvent.change(input, { target: { value: 'hello' } });
    expect(sendBtn).not.toBeDisabled();
  });

  it('dodges the iOS Safari virtual keyboard by translating bottom by the inset', () => {
    // Simulate keyboard open: window.innerHeight stays at 812 but the
    // visual viewport collapses to 412 → 400px of keyboard occlusion.
    vi.mocked(useVisualViewport).mockReturnValue({ height: 412, offsetTop: 0 });
    renderDock();
    const dock = screen.getByTestId('mobile-chat-dock');
    // `bottom` is set inline via style so the dock sits above the keyboard.
    expect(dock.getAttribute('style') ?? '').toMatch(/bottom: 400px/);
    expect(dock.getAttribute('data-keyboard-inset')).toBe('400');
  });

  it('rests at bottom: 0 with safe-area padding when the keyboard is closed', () => {
    vi.mocked(useVisualViewport).mockReturnValue({ height: 812, offsetTop: 0 });
    renderDock();
    const dock = screen.getByTestId('mobile-chat-dock');
    const style = dock.getAttribute('style') ?? '';
    // No keyboard inset — natural bottom-anchored position.
    expect(style).toMatch(/bottom: 0/);
    // JSDOM strips the `env(...)` CSS function from inline `padding-bottom`
    // so we can't assert against the serialised style. The component
    // exposes a `data-safe-area` marker that confirms the safe-area
    // branch is engaged (set only when the keyboard is closed).
    expect(dock.getAttribute('data-safe-area')).toBe('true');
    expect(dock.hasAttribute('data-keyboard-inset')).toBe(false);
  });

  it('throws a useful error when used outside the provider', () => {
    // Mirrors the contract every other context-driven primitive in apps/web
    // enforces — surface a clear message instead of silently no-oping.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<MobileChatDock />)).toThrow(/ChatLauncherProvider/);
    consoleError.mockRestore();
  });
});
