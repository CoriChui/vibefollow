import { useEffect } from 'react';

/**
 * Attaches a global keyboard listener for Cmd+K (Mac) / Ctrl+K (Windows/Linux)
 * that calls `toggle`. Suppressed when focus is inside an editable element
 * UNLESS the chat slide-over is already open (so users can close it from the input).
 */
export function useCmdK(toggle: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isMac = /mac/i.test(navigator.platform);
      const meta = isMac ? e.metaKey : e.ctrlKey;
      if (!(meta && e.key.toLowerCase() === 'k')) return;
      const target = e.target as HTMLElement | null;
      const inEditable =
        target?.isContentEditable || target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
      // Allow toggling when slide-over already open (so users can close from input)
      if (inEditable && !document.getElementById('chat-slide-over')?.dataset.open) return;
      e.preventDefault();
      toggle();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [toggle]);
}
