import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useCmdK } from './useCmdK';

// Helper to fire a keydown event on document
function fireKeydown(options: Partial<KeyboardEvent> & { key: string }) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...options,
  });
  document.dispatchEvent(event);
  return event;
}

describe('useCmdK', () => {
  let toggle: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    toggle = vi.fn();
    // Reset platform to mac-like for most tests
    Object.defineProperty(navigator, 'platform', {
      value: 'MacIntel',
      configurable: true,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('calls toggle on Cmd+K (Meta) on mac', () => {
    renderHook(() => useCmdK(toggle));
    fireKeydown({ key: 'k', metaKey: true });
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('does NOT call toggle on Ctrl+K on mac (wrong modifier)', () => {
    renderHook(() => useCmdK(toggle));
    fireKeydown({ key: 'k', ctrlKey: true, metaKey: false });
    expect(toggle).not.toHaveBeenCalled();
  });

  it('calls toggle on Ctrl+K on non-mac', () => {
    Object.defineProperty(navigator, 'platform', {
      value: 'Win32',
      configurable: true,
    });
    renderHook(() => useCmdK(toggle));
    fireKeydown({ key: 'k', ctrlKey: true });
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('does NOT call toggle on Cmd+K when focus is inside an INPUT (slide-over closed)', () => {
    renderHook(() => useCmdK(toggle));

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();

    // No slide-over element present → suppressed
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'k',
      metaKey: true,
    });
    Object.defineProperty(event, 'target', { value: input, configurable: true });
    document.dispatchEvent(event);

    expect(toggle).not.toHaveBeenCalled();
    document.body.removeChild(input);
  });

  it('DOES call toggle on Cmd+K when focus is inside an INPUT but slide-over is open', () => {
    renderHook(() => useCmdK(toggle));

    // Simulate an open slide-over by creating the element
    const slideOver = document.createElement('div');
    slideOver.id = 'chat-slide-over';
    slideOver.dataset.open = 'true';
    document.body.appendChild(slideOver);

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();

    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'k',
      metaKey: true,
    });
    Object.defineProperty(event, 'target', { value: input, configurable: true });
    document.dispatchEvent(event);

    expect(toggle).toHaveBeenCalledOnce();

    document.body.removeChild(slideOver);
    document.body.removeChild(input);
  });

  it('removes the event listener on unmount', () => {
    const { unmount } = renderHook(() => useCmdK(toggle));
    unmount();
    fireKeydown({ key: 'k', metaKey: true });
    expect(toggle).not.toHaveBeenCalled();
  });

  it('does not call toggle for unrelated keys', () => {
    renderHook(() => useCmdK(toggle));
    fireKeydown({ key: 'j', metaKey: true });
    fireKeydown({ key: 'k' }); // no modifier
    expect(toggle).not.toHaveBeenCalled();
  });
});
