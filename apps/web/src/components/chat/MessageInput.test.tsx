/**
 * MessageInput — R24 dictation tests.
 *
 * The Web Speech API is browser-only and jsdom doesn't ship it. We install
 * a minimal mock on `window.webkitSpeechRecognition` for the "supported"
 * cases so we can drive `onresult` + `onend` callbacks deterministically.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { MessageInput } from './MessageInput';

// Capture the most recent mock instance so each test can fire onresult.
let lastInstance: MockRecognition | null = null;

class MockRecognition {
  lang = 'en-US';
  continuous = false;
  interimResults = false;
  onresult: ((ev: { resultIndex: number; results: unknown }) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  startCalls = 0;
  stopCalls = 0;
  abortCalls = 0;
  start(): void {
    this.startCalls += 1;
  }
  stop(): void {
    this.stopCalls += 1;
    this.onend?.();
  }
  abort(): void {
    this.abortCalls += 1;
  }
  /** Test-only helper: simulate a finalised phrase. */
  fireResult(transcript: string): void {
    if (!this.onresult) return;
    this.onresult({
      resultIndex: 0,
      results: {
        length: 1,
        0: {
          length: 1,
          isFinal: true,
          0: { transcript, confidence: 0.95 },
        },
      },
    });
  }

  /** Test-only helper: simulate an interim (in-flight) phrase. */
  fireInterim(transcript: string): void {
    if (!this.onresult) return;
    this.onresult({
      resultIndex: 0,
      results: {
        length: 1,
        0: {
          length: 1,
          isFinal: false,
          0: { transcript, confidence: 0.5 },
        },
      },
    });
  }
}

function installMockSpeechRecognition() {
  // A regular function returning an object behaves as a constructor when
  // called with `new` — JavaScript hands back the explicit return value. We
  // exploit that to avoid the `extends class` + `this`-capture pattern that
  // trips eslint's no-this-alias rule.
  function Ctor(this: unknown): MockRecognition {
    const instance = new MockRecognition();
    lastInstance = instance;
    return instance;
  }
  (window as unknown as { webkitSpeechRecognition: unknown }).webkitSpeechRecognition = Ctor;
}

function uninstallMockSpeechRecognition() {
  delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
  delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
  lastInstance = null;
}

describe('MessageInput — R24 dictation', () => {
  beforeEach(() => {
    uninstallMockSpeechRecognition();
  });

  afterEach(() => {
    uninstallMockSpeechRecognition();
  });

  it('hides the mic button when SpeechRecognition is not available', () => {
    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    expect(screen.queryByRole('button', { name: /start dictation/i })).not.toBeInTheDocument();
    // Helper line should NOT mention the mic affordance.
    expect(screen.getByText(/Enter to send/i).textContent).not.toMatch(/dictate/i);
  });

  it('renders the mic button when the browser supports SpeechRecognition', () => {
    installMockSpeechRecognition();
    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    expect(screen.getByRole('button', { name: /start dictation/i })).toBeInTheDocument();
    expect(screen.getByText(/dictate/i)).toBeInTheDocument();
  });

  it('clicking the mic starts recognition and flips aria-pressed', () => {
    installMockSpeechRecognition();
    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);

    const mic = screen.getByRole('button', { name: /start dictation/i });
    expect(mic).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(mic);

    expect(lastInstance?.startCalls).toBe(1);
    const recBtn = screen.getByRole('button', { name: /stop dictation/i });
    expect(recBtn).toHaveAttribute('aria-pressed', 'true');
  });

  it('appends a finalised transcript into the textarea', () => {
    installMockSpeechRecognition();
    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    const mic = screen.getByRole('button', { name: /start dictation/i });
    const textarea = screen.getByLabelText('Chat message input') as HTMLTextAreaElement;

    // Pre-fill the textarea to confirm append vs replace.
    fireEvent.change(textarea, { target: { value: 'pause' } });
    fireEvent.click(mic);
    lastInstance?.fireResult('the welcome sequence');

    expect(textarea.value).toBe('pause the welcome sequence');
  });

  it('clicking the recording button stops recognition and clears the pressed state', () => {
    installMockSpeechRecognition();
    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);

    fireEvent.click(screen.getByRole('button', { name: /start dictation/i }));
    expect(lastInstance?.startCalls).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: /stop dictation/i }));
    expect(lastInstance?.stopCalls).toBe(1);
    expect(screen.getByRole('button', { name: /start dictation/i })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('submit also stops any in-flight dictation so the recognition does not leak', () => {
    installMockSpeechRecognition();
    const onSubmit = vi.fn();
    render(<MessageInput onSubmit={onSubmit} disabled={false} />);

    const textarea = screen.getByLabelText('Chat message input') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'list users' } });
    fireEvent.click(screen.getByRole('button', { name: /start dictation/i }));
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));

    expect(onSubmit).toHaveBeenCalledWith('list users');
    expect(lastInstance?.stopCalls).toBe(1);
  });

  it('enables interim streaming on the recogniser and renders interim text as a preview', async () => {
    installMockSpeechRecognition();
    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    fireEvent.click(screen.getByRole('button', { name: /start dictation/i }));

    // interimResults must be true for streaming UX.
    expect(lastInstance?.interimResults).toBe(true);

    // Simulate the recogniser yielding partial text. Direct callback
    // invocation bypasses React's event system, so wrap in act() to flush
    // the resulting state update before asserting.
    act(() => {
      lastInstance?.fireInterim('pause the welcome');
    });
    await waitFor(() => {
      expect(screen.getByTestId('dictation-interim').textContent).toContain('pause the welcome');
    });

    // The interim text should NOT have been committed to the textarea yet —
    // only finalised phrases land there.
    const textarea = screen.getByLabelText('Chat message input') as HTMLTextAreaElement;
    expect(textarea.value).toBe('');

    // When the phrase finalises, it lands in the textarea and the interim
    // preview clears.
    act(() => {
      lastInstance?.fireResult('pause the welcome sequence');
    });
    expect(textarea.value).toBe('pause the welcome sequence');
  });

  it('renders the language picker only when dictation is supported', () => {
    installMockSpeechRecognition();
    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    expect(screen.getByRole('combobox', { name: /dictation language/i })).toBeInTheDocument();
  });

  it('does not render the language picker when speech is unsupported', () => {
    // No installMockSpeechRecognition — webkitSpeechRecognition is absent.
    render(<MessageInput onSubmit={vi.fn()} disabled={false} />);
    expect(screen.queryByRole('combobox', { name: /dictation language/i })).not.toBeInTheDocument();
  });
});
