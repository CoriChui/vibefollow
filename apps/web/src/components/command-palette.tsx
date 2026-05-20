/**
 * CommandPalette — global ⌘K (Ctrl+K on non-Mac) overlay that ships
 * the chat-first dashboard's keyboard-first navigation. Single
 * always-mounted instance, listens for the shortcut on `document`,
 * and renders nothing until summoned.
 *
 * Surface today:
 *   - Pages (Dashboard, Queue, Inbox, Users, Analytics, Sequences,
 *     Audiences, Settings, Billing, Knowledge, Documentation ↗)
 *   - "Ask AI" escape — when no pages match an input ≥4 chars, an
 *     action row forwards the text to the chat orchestrator via
 *     useChatLauncher.submit. The launcher opens the chat sheet on
 *     submit so the founder lands inside the assistant immediately.
 *
 * Out of scope for M1: indexing users/drafts/sequences inside the
 * palette (would require background fetches + caching). The Ask AI
 * escape covers the same intent ("send a test email to konstantin")
 * via the chat tools — no new index needed yet.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from './ui/dialog';
import { useChatLauncher } from '@/lib/chat-launcher';
import { rankItems } from '@/lib/command-matcher';

interface PageEntry {
  readonly id: string;
  readonly label: string;
  readonly alias: string;
  readonly to?: string;
  readonly href?: string;
  readonly glyph: string;
}

const PAGES: readonly PageEntry[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    alias: 'home overview',
    glyph: '◧',
    to: '/projects/dashboard',
  },
  { id: 'queue', label: 'Queue', alias: 'pending drafts', glyph: '☰', to: '/projects/queue' },
  { id: 'replies', label: 'Inbox', alias: 'replies', glyph: '✉', to: '/projects/replies' },
  { id: 'users', label: 'Users', alias: 'tracked users', glyph: '◉', to: '/projects/users' },
  {
    id: 'analytics',
    label: 'Analytics',
    alias: 'metrics charts',
    glyph: '⌭',
    to: '/projects/analytics',
  },
  {
    id: 'sequences',
    label: 'Sequences',
    alias: 'trigger rules sends',
    glyph: '↬',
    to: '/projects/sequences',
  },
  {
    id: 'settings',
    label: 'Settings',
    alias: 'preferences brand',
    glyph: '⚙',
    to: '/projects/settings',
  },
  {
    id: 'knowledge',
    label: 'Knowledge base',
    alias: 'memory documents',
    glyph: '☷',
    to: '/projects/settings?tab=content',
  },
  {
    id: 'billing',
    label: 'Billing',
    alias: 'subscription invoices',
    glyph: '⊟',
    to: '/projects/billing',
  },
  { id: 'switch', label: 'Switch project', alias: 'change project', glyph: '⤭', to: '/projects' },
  {
    id: 'docs',
    label: 'Documentation',
    alias: 'help docs guide',
    glyph: '?',
    href: 'https://docs.vibefollow.com',
  },
];

const ASK_AI_MIN_LEN = 4;

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { submit, openChat } = useChatLauncher();

  // Global ⌘K / Ctrl+K listener. Cleans up on unmount.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const isMac = navigator.platform.toLowerCase().includes('mac');
      const modifier = isMac ? e.metaKey : e.ctrlKey;
      if (modifier && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // Reset query when opening so each summon is a fresh search.
  useEffect(() => {
    if (open) {
      setQuery('');
      // Defer focus to next paint so Radix's autoFocus traps don't fight ours.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const matches = useMemo<PageEntry[]>(() => {
    if (!query.trim()) return PAGES.slice(0, 8);
    return rankItems(
      query,
      PAGES.map((p) => ({ item: p, text: p.label, alias: p.alias })),
      8,
    );
  }, [query]);

  const showAskAi = matches.length === 0 && query.trim().length >= ASK_AI_MIN_LEN;

  const handleSelect = useCallback(
    (entry: PageEntry) => {
      setOpen(false);
      if (entry.href) {
        window.open(entry.href, '_blank', 'noopener');
      } else if (entry.to) {
        void navigate(entry.to);
      }
    },
    [navigate],
  );

  const handleAskAi = useCallback(() => {
    setOpen(false);
    void submit(query.trim());
    openChat();
    setQuery('');
  }, [submit, openChat, query]);

  // Keyboard navigation inside the palette: arrows + enter.
  const [highlight, setHighlight] = useState(0);
  useEffect(() => {
    setHighlight(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent): void {
      const items = showAskAi ? [{ id: 'ask-ai' } as const] : matches;
      if (items.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlight((h) => (h + 1) % items.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlight((h) => (h - 1 + items.length) % items.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (showAskAi) {
          handleAskAi();
        } else {
          const entry = matches[highlight] ?? matches[0];
          if (entry) handleSelect(entry);
        }
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, matches, highlight, showAskAi, handleAskAi, handleSelect]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="max-w-[640px] p-0 overflow-hidden"
        mobileVariant="centered"
        aria-label="Command palette"
      >
        {/* Hidden a11y title + description — Radix requires both for screen
            readers; the visible UI is the input + results below. */}
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Search pages or forward a question to the AI assistant.
        </DialogDescription>
        <div className="px-4 py-3 border-b-[1.5px] border-charcoal flex items-center gap-3">
          <span aria-hidden="true" className="text-charcoal-soft text-lg">
            ⌘
          </span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a page, or type to ask the AI…"
            aria-label="Command palette input"
            className="flex-1 bg-transparent text-charcoal text-base placeholder:text-charcoal-soft focus:outline-none"
          />
          <kbd className="font-mono text-[10px] leading-none px-1.5 py-1 border border-line rounded text-charcoal-soft">
            ESC
          </kbd>
        </div>

        <div className="max-h-[400px] overflow-y-auto py-2" role="listbox" aria-label="Results">
          {matches.length > 0 && (
            <>
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft px-4 py-2">
                Pages
              </div>
              {matches.map((entry, idx) => (
                <button
                  key={entry.id}
                  type="button"
                  role="option"
                  aria-selected={idx === highlight}
                  onClick={() => handleSelect(entry)}
                  onMouseEnter={() => setHighlight(idx)}
                  className={`w-full flex items-center gap-3 px-4 py-2 text-left transition-colors ${
                    idx === highlight
                      ? 'bg-charcoal text-cream'
                      : 'text-charcoal hover:bg-cream-warm'
                  }`}
                >
                  <span aria-hidden="true" className="w-5 text-center text-lg">
                    {entry.glyph}
                  </span>
                  <span className="flex-1 truncate">{entry.label}</span>
                  {entry.href && (
                    <span aria-hidden="true" className="text-[10px] opacity-60">
                      ↗
                    </span>
                  )}
                </button>
              ))}
            </>
          )}

          {showAskAi && (
            <>
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft px-4 py-2">
                Ask the AI
              </div>
              <button
                type="button"
                role="option"
                aria-selected
                onClick={handleAskAi}
                className="w-full flex items-center gap-3 px-4 py-3 text-left bg-rust/10 text-charcoal hover:bg-rust/15 transition-colors"
              >
                <span aria-hidden="true" className="w-5 text-center text-lg">
                  💬
                </span>
                <span className="flex-1">
                  <span className="block text-sm font-medium">Ask: “{query.trim()}”</span>
                  <span className="block text-[11px] text-charcoal-soft mt-0.5">
                    Forward to the assistant
                  </span>
                </span>
              </button>
            </>
          )}

          {matches.length === 0 && !showAskAi && (
            <div className="px-4 py-6 text-center text-sm text-charcoal-soft italic">
              {query.trim().length === 0
                ? 'Type to search'
                : `Type ${ASK_AI_MIN_LEN - query.trim().length} more character${ASK_AI_MIN_LEN - query.trim().length === 1 ? '' : 's'} to ask the AI…`}
            </div>
          )}
        </div>

        <div className="px-4 py-2 border-t-[1.5px] border-line bg-cream-warm/40 flex items-center justify-between text-[11px] text-charcoal-soft font-mono">
          <span>↑↓ navigate · ↵ select · esc close</span>
          <span>⌘K to toggle</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
